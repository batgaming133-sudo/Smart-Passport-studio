import sys
from pathlib import Path
import mediapipe as mp
from PIL import Image, ImageEnhance, ImageFilter, ImageColor, ImageOps

BASE_DIR = Path(__file__).resolve().parent
MODEL_PATH = BASE_DIR / "face_detector.tflite"

def process_photo(input_path, output_path, layout="35x45", background="keep", enhance="yes"):
    if not MODEL_PATH.exists():
        raise FileNotFoundError("face_detector.tflite model file is missing.")
    image = Image.open(input_path).convert("RGBA")
    width, height = image.size
    if background != "keep":
        alpha = image.getchannel("A")
        alpha_min, alpha_max = alpha.getextrema()
        if alpha_min == 255:
            raise ValueError(
                "Background removal returned an opaque image. "
                "Check your iLoveAPI key and background-removal response."
            )
    options = mp.tasks.vision.FaceDetectorOptions(
        base_options=mp.tasks.BaseOptions(model_asset_path=str(MODEL_PATH)),
        running_mode=mp.tasks.vision.RunningMode.IMAGE,
        min_detection_confidence=0.65
    )
    mp_image = mp.Image.create_from_file(str(input_path))
    with mp.tasks.vision.FaceDetector.create_from_options(options) as detector:
        result = detector.detect(mp_image)
    if not result.detections:
        raise ValueError("Face not detected. Use a clear front-facing photo.")

    detection = max(result.detections, key=lambda item: item.bounding_box.width * item.bounding_box.height)
    box = detection.bounding_box
    face_top = box.origin_y
    face_width = box.width
    face_height = box.height
    center_x = box.origin_x + face_width / 2

    # More room above the forehead because the detector box usually excludes hair.
    crop_top = face_top - face_height * 1.15
    crop_bottom = face_top + face_height * 2.55
    ratio = (25 / 35) if layout == "25x35" else (32 / 42)
    crop_height = crop_bottom - crop_top
    crop_width = crop_height * ratio
    if crop_width > width:
        crop_width = float(width)
        crop_height = crop_width / ratio
    if crop_height > height:
        crop_height = float(height)
        crop_width = crop_height * ratio

    left = max(0.0, min(center_x - crop_width / 2, width - crop_width))
    top = max(0.0, min(crop_top, height - crop_height))
    photo = image.crop((round(left), round(top), round(left + crop_width), round(top + crop_height)))
    out_w, out_h = (295, 413) if layout == "25x35" else (378, 496)
    photo = photo.resize((out_w, out_h), Image.Resampling.LANCZOS)

    if enhance == "yes":
        # Keep the original alpha mask intact. Converting a transparent PNG
        # straight to RGB turns transparent pixels black; that black then
        # becomes an opaque background after enhancement. Enhance RGB only,
        # then restore the untouched alpha channel before compositing.
        alpha = photo.getchannel("A")
        rgb = ImageOps.autocontrast(photo.convert("RGB"), cutoff=0.35)
        rgb = ImageEnhance.Brightness(rgb).enhance(1.055)
        rgb = ImageEnhance.Contrast(rgb).enhance(1.075)
        rgb = ImageEnhance.Color(rgb).enhance(1.045)
        rgb = ImageEnhance.Sharpness(rgb).enhance(1.35)
        rgb = rgb.filter(ImageFilter.UnsharpMask(radius=1.0, percent=55, threshold=4))
        photo = rgb.convert("RGBA")
        photo.putalpha(alpha)

    if background == "keep":
        final = photo.convert("RGB")
    else:
        try:
            rgb = ImageColor.getrgb(background)
        except Exception as error:
            raise ValueError(f"Invalid background colour: {background}") from error
        canvas = Image.new("RGBA", photo.size, rgb + (255,))
        final = Image.alpha_composite(canvas, photo).convert("RGB")
    final.save(output_path, "JPEG", quality=96, subsampling=0, dpi=(300, 300))
    print("SUCCESS: Passport photo created with extra headroom and colour correction.")

if __name__ == "__main__":
    if len(sys.argv) < 3:
        print("Usage: python process_photo.py input.jpg output.jpg [layout] [background] [enhance]")
        sys.exit(1)
    try:
        process_photo(sys.argv[1], sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else "35x45",
                      sys.argv[4] if len(sys.argv) > 4 else "keep",
                      sys.argv[5] if len(sys.argv) > 5 else "yes")
    except Exception as error:
        print(f"ERROR: {error}")
        sys.exit(1)
