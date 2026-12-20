# the inbox: another app (e.g. LoRA Forge) saves a scene through /moss_layout/scenes/save,
# then leaves "open this scene" here; the open MOSS Layout tab takes it and loads it.
import re
import threading

MAX_IMAGE_CHARS = 20 * 1024 * 1024  # a data URL longer than this is refused
DATA_URL_RE = re.compile(r"^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=\s]+$")


class InboxError(Exception):
    """A request the sender can fix; the message is shown to them."""


class Inbox:
    """One waiting request; a newer one replaces it."""

    def __init__(self):
        self._lock = threading.Lock()
        self._pending = None

    def put(self, scene: str, image: str = "", keep_lora: bool = False, keep_characters: bool = False) -> None:
        scene = (scene or "").strip()
        if not scene:
            raise InboxError("scene is empty")
        image = image or ""
        if image and (len(image) > MAX_IMAGE_CHARS or not DATA_URL_RE.match(image)):
            raise InboxError("image must be a PNG, JPEG or WebP data URL under 20 MB")
        with self._lock:
            self._pending = {"scene": scene, "image": image, "keep_lora": bool(keep_lora), "keep_characters": bool(keep_characters)}

    def take(self):
        with self._lock:
            pending, self._pending = self._pending, None
        return pending
