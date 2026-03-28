from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from config import settings
from routers.scan import router as scan_router
from routers.complete import router as complete_router
from routers.learn import router as learn_router

app = FastAPI(
    title="Sight-Line API",
    version="0.1.0",
    description="Real-time object guidance — scan an object, get a spoken instruction.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in settings.CORS_ORIGINS.split(",") if o.strip()],
    allow_credentials=False,
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)

app.include_router(scan_router)
app.include_router(complete_router)
app.include_router(learn_router)


@app.get("/health")
async def health():
    return {"status": "ok", "version": "0.1.0"}
