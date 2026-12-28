import os

import gradio as gr

from modules import script_callbacks

# character library routes
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

from lib_moss_layout.characters import CharacterError, CharacterNotFound, CharacterStore
from lib_moss_layout.scenes import SceneError, SceneExists, SceneNotFound, SceneStore

EXT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHARACTERS_DIR = os.path.join(EXT_DIR, "characters")
SCENES_DIR = os.path.join(EXT_DIR, "JSONscenes")  # Save JSON / Load JSON read and write here


def builder_ui():
    return [(gr.Blocks(), "MOSS Layout", "moss-layout")]


script_callbacks.on_ui_tabs(builder_ui)


class FileBody(BaseModel):
    name: str


class SaveBody(BaseModel):
    name: str
    abbr: str
    full_name: str
    description: str
    tags: list[str] = []  # optional MOSS tags, cleaned by the store


class DeleteBody(BaseModel):
    name: str
    abbr: str


class ReorderBody(BaseModel):
    name: str
    order: list[str]


class ImportBody(BaseModel):
    name: str
    content: str


def _call(fn, *args):
    try:
        return fn(*args)
    except CharacterNotFound as e:
        raise HTTPException(status_code=404, detail=str(e))
    except CharacterError as e:
        raise HTTPException(status_code=400, detail=str(e))


def characters_api(_demo: gr.Blocks, app: FastAPI):
    store = CharacterStore(CHARACTERS_DIR)
    base = "/moss_layout/characters"

    @app.get(f"{base}/files")
    def list_files():
        return {"files": _call(store.list_files)}

    @app.get(f"{base}/file")
    def read_file(name: str):
        return _call(store.read, name)

    @app.post(f"{base}/file")
    def create_file(body: FileBody):
        return _call(store.create, body.name)

    @app.post(f"{base}/save")
    def save_character(body: SaveBody):
        return _call(store.save_character, body.name, body.abbr, body.full_name, body.description, body.tags)

    @app.post(f"{base}/delete")
    def delete_character(body: DeleteBody):
        return _call(store.delete_character, body.name, body.abbr)

    @app.post(f"{base}/reorder")
    def reorder(body: ReorderBody):
        return _call(store.reorder, body.name, body.order)

    @app.post(f"{base}/delete_file")  # moves the file into characters/deleted/
    def delete_file(body: FileBody):
        return _call(store.delete_file, body.name)

    @app.post(f"{base}/import")
    def import_file(body: ImportBody):
        return _call(store.import_file, body.name, body.content)


script_callbacks.on_app_started(characters_api)


class SceneBody(BaseModel):
    path: str
    content: str
    overwrite: bool = False


def _scene_call(fn, *args):
    try:
        return fn(*args)
    except SceneNotFound as e:
        raise HTTPException(status_code=404, detail=str(e))
    except SceneExists as e:
        raise HTTPException(status_code=409, detail=str(e))
    except SceneError as e:
        raise HTTPException(status_code=400, detail=str(e))


def scenes_api(_demo: gr.Blocks, app: FastAPI):
    store = SceneStore(SCENES_DIR)
    base = "/moss_layout/scenes"

    @app.get(f"{base}/list")
    def list_scenes():
        return {"files": _scene_call(store.list)}

    @app.get(f"{base}/file")
    def read_scene(path: str):
        return _scene_call(store.read, path)

    @app.get(f"{base}/pick")  # Load JSON: the Windows Open dialog, starting in JSONscenes
    def pick_scene(start: str = ""):
        return _scene_call(store.pick, start)

    @app.post(f"{base}/save")
    def save_scene(body: SceneBody):
        return _scene_call(store.save, body.path, body.content, body.overwrite)


script_callbacks.on_app_started(scenes_api)


# inbox: another app saves a scene (above), then asks the open tab to load it
from lib_moss_layout.inbox import Inbox, InboxError  # noqa: E402

INBOX = Inbox()


class InboxBody(BaseModel):
    scene: str
    image: str = ""  # data URL of the reference image, already at the layout's canvas size
    keep_lora: bool = False  # leave the loaded LoRA (Extra and its trigger words) in place
    keep_characters: bool = False  # leave the loaded characters (caption lines and boxes) in place


def inbox_api(_demo: gr.Blocks, app: FastAPI):
    base = "/moss_layout/inbox"

    @app.post(base)
    def put_inbox(body: InboxBody):
        try:
            INBOX.put(body.scene, body.image, body.keep_lora, body.keep_characters)
        except InboxError as e:
            raise HTTPException(status_code=400, detail=str(e))
        return {"ok": True}

    @app.get(base)
    def take_inbox():
        return {"pending": INBOX.take()}

    # lets a sender check first: an older version would ignore the keep options and replace everything
    @app.get(base + "/options")
    def inbox_options():
        return {"keep": ["lora", "characters"]}


script_callbacks.on_app_started(inbox_api)


# depth: the reference image as a depth map, for MOSS's depth control LoRA
from lib_moss_layout.depth import DEPTH_LORA, MODEL_FILE, DepthError, depth_map, png_data_url, read_image  # noqa: E402


class DepthBody(BaseModel):
    image: str  # data URL of the reference image


def _has_lora(name: str) -> bool:
    import networks  # Forge's LoRA extension

    if name not in networks.available_networks:
        networks.list_available_networks()  # it may have been added since startup
    return name in networks.available_networks


def depth_api(_demo: gr.Blocks, app: FastAPI):
    from modules.paths_internal import models_path

    model_path = os.path.join(models_path, "ControlNetPreprocessor", "depth_anything_v2", MODEL_FILE)

    @app.post("/moss_layout/depth")
    def make_depth(body: DepthBody):
        try:
            if not _has_lora(DEPTH_LORA):
                raise DepthError(f"the depth LoRA is missing. Put {DEPTH_LORA}.safetensors in your LoRA folder")
            return {"image": png_data_url(depth_map(read_image(body.image), model_path)), "lora": DEPTH_LORA}
        except DepthError as e:
            raise HTTPException(status_code=400, detail=str(e))


script_callbacks.on_app_started(depth_api)


# picture: the layout saved in a picture Forge made
import io  # noqa: E402

from fastapi import Request  # noqa: E402
from PIL import Image, UnidentifiedImageError  # noqa: E402

from lib_moss_layout.picture import layout_prompt  # noqa: E402


def picture_api(_demo: gr.Blocks, app: FastAPI):
    from modules.images import read_info_from_image

    @app.post("/moss_layout/picture")  # the body is the picture file itself
    async def read_picture(request: Request):
        try:
            image = Image.open(io.BytesIO(await request.body()))
        except (UnidentifiedImageError, OSError) as e:
            raise HTTPException(status_code=400, detail="that file could not be read as a picture") from e
        info, _ = read_info_from_image(image)
        return {"layout": layout_prompt(info, image.size)}


script_callbacks.on_app_started(picture_api)


# boxes: the reference image turned into a layout by the LoRA Forge app on this PC
from lib_moss_layout.lora_forge import BoxesError, BoxesJob  # noqa: E402
from modules.shared import OptionInfo, opts  # noqa: E402


def _boxes_settings():
    opts.add_option(
        "moss_layout_lora_forge_dir",
        OptionInfo("", "LoRA Forge folder", section=("moss_layout", "MOSS Layout"), category_id="sd").info(
            "for Boxes from picture, which needs the separate LoRA Forge app; for example C:\\Apps\\LoRA Forge"
        ),
    )


script_callbacks.on_ui_settings(_boxes_settings)


def _free_gpu():
    """Unload the picture model, and make Generate wait in Forge's queue until the boxes are done."""
    from modules import sd_models
    from modules.call_queue import queue_lock
    from modules_forge import main_thread

    if not queue_lock.acquire(blocking=False):
        raise BoxesError("Forge is busy. Try again when it has finished")
    try:
        main_thread.run_and_wait_result(sd_models.unload_model_weights)
    except BaseException:
        queue_lock.release()
        raise
    return queue_lock.release


BOXES = BoxesJob(_free_gpu)


class BoxesBody(BaseModel):
    image: str  # data URL of the reference image
    omit: list[str] = []
    canvas: str = "auto"
    think: bool = False
    recheck: dict | None = None  # a layout whose text is read again, instead of a new layout
    who: bool = False  # stop to ask who the people found are


class WhoBody(BaseModel):
    id: int
    picks: dict[str, dict]  # {"1": {"abbr", "name", "description"} or {"unknown": "unknown man"}}


def boxes_api(_demo: gr.Blocks, app: FastAPI):
    base = "/moss_layout/boxes"

    @app.post(base)
    def start_boxes(body: BoxesBody):
        try:
            return {"id": BOXES.start(opts.moss_layout_lora_forge_dir, read_image(body.image), body.omit, body.canvas, body.think, body.recheck, body.who)}
        except (BoxesError, DepthError) as e:  # DepthError: the picture could not be read
            raise HTTPException(status_code=400, detail=str(e))

    @app.get(base)
    def boxes_status():
        return BOXES.status()

    @app.post(f"{base}/who")
    def name_people(body: WhoBody):
        try:
            BOXES.answer(body.id, body.picks)
        except BoxesError as e:
            raise HTTPException(status_code=400, detail=str(e))
        return {"ok": True}

    @app.post(f"{base}/stop")
    def stop_boxes():
        BOXES.stop()
        return {"ok": True}


script_callbacks.on_app_started(boxes_api)
