import asyncio
import base64
import json
import google.generativeai as genai
from config import settings
from prompts.scan_prompt import SYSTEM_PROMPT

genai.configure(api_key=settings.GEMINI_API_KEY)

async def test():
    model = genai.GenerativeModel(
        model_name=settings.VISION_MODEL,
        system_instruction=SYSTEM_PROMPT,
        generation_config=genai.GenerationConfig(
            response_mime_type="application/json",
            temperature=0.2,
        ),
    )
    # Generate a simple blank image with a red square at top right
    from PIL import Image, ImageDraw
    import io
    img = Image.new('RGB', (640, 480), color='white')
    d = ImageDraw.Draw(img)
    # Draw red square at x=400, y=100, w=100, h=100
    d.rectangle([400, 100, 500, 200], fill="red")
    
    buf = io.BytesIO()
    img.save(buf, format='JPEG')
    image_bytes = buf.getvalue()
    
    image_part = {"mime_type": "image/jpeg", "data": image_bytes}
    response = await asyncio.to_thread(
        model.generate_content,
        [image_part, "Where is the red square?"]
    )
    print("Raw Output:", response.text)

asyncio.run(test())
