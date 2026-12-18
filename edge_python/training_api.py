"""Internal Vercel service for the warehouse training pipeline."""

from argparse import Namespace
from typing import Any

from fastapi import FastAPI
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from train_gbdt_pipeline import TrainingDatasetError, train_dataset


class PreparedDataset(BaseModel):
    manifest: dict[str, Any]
    records: list[dict[str, Any]]


class TrainingOptions(BaseModel):
    model_version: str
    model_name: str
    run_id: str
    n_estimators: int
    learning_rate: float
    max_depth: int
    l2_reg: float
    min_samples_leaf: int
    tune: bool


class TrainingRequest(BaseModel):
    dataset: PreparedDataset
    options: TrainingOptions


app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)


@app.post("/train")
def train(request: TrainingRequest):
    try:
        summary, artifact = train_dataset(
            request.dataset.model_dump(), Namespace(**request.options.model_dump())
        )
    except TrainingDatasetError as error:
        return JSONResponse(status_code=422, content={"error": str(error)})

    return {"summary": summary, "artifact": artifact}
