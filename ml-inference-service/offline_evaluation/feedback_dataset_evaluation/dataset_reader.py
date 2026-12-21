from __future__ import annotations

import io
import json
from pathlib import Path

from offline_evaluation.feedback_dataset_evaluation.artifact_integrity import (
    BoundedArtifactReadError,
    read_bounded_regular_file,
    sha256_hex,
)
from offline_evaluation.json_contract import JsonContractError, loads_strict_json
from offline_evaluation.feedback_dataset_evaluation.dataset_schema import (
    FeedbackDatasetFormatError,
    FeedbackDatasetValidationError,
    MAX_FEEDBACK_DATASET_BYTES,
    MAX_DATASET_RECORDS,
    MAX_JSONL_LINE_LENGTH,
    MAX_JSONL_NON_EMPTY_LINES,
    validate_metadata,
    validate_record_count,
    validate_record_line,
)
from offline_evaluation.feedback_dataset_evaluation.models import (
    DatasetSourceOrigin,
    FeedbackDataset,
    _validated_dataset_read,
    feedback_dataset_content_commitment,
)


def read_feedback_dataset_jsonl(
    path: str | Path,
    *,
    source_origin: DatasetSourceOrigin = DatasetSourceOrigin.UNVERIFIED_EXTERNAL,
) -> FeedbackDataset:
    if not isinstance(source_origin, DatasetSourceOrigin):
        raise FeedbackDatasetValidationError("feedback dataset source origin is invalid")
    source = Path(path)
    try:
        source_bytes = read_bounded_regular_file(
            source,
            "feedback dataset JSONL input",
            MAX_FEEDBACK_DATASET_BYTES,
        )
    except BoundedArtifactReadError as exception:
        if not source.exists():
            raise FileNotFoundError(f"feedback dataset JSONL input does not exist: {source}") from exception
        raise FeedbackDatasetValidationError(str(exception)) from exception
    try:
        source_text = source_bytes.decode("utf-8")
    except UnicodeDecodeError as exception:
        raise FeedbackDatasetFormatError("feedback dataset JSONL input must be UTF-8") from exception

    metadata = None
    records = []
    metadata_lines = 0
    dataset_record_lines = 0
    non_empty_lines = 0
    for line_number, raw_line in enumerate(io.StringIO(source_text, newline=None), start=1):
        line = raw_line.strip()
        if not line:
            continue
        non_empty_lines += 1
        if non_empty_lines > MAX_JSONL_NON_EMPTY_LINES:
            raise FeedbackDatasetValidationError("feedback dataset JSONL exceeds maximum non-empty lines")
        if len(line) > MAX_JSONL_LINE_LENGTH:
            raise FeedbackDatasetValidationError("feedback dataset JSONL line exceeds maximum length")
        try:
            payload = loads_strict_json(line)
        except (json.JSONDecodeError, JsonContractError) as exception:
            raise FeedbackDatasetFormatError(f"malformed JSONL at line {line_number}") from exception
        if not isinstance(payload, dict):
            raise FeedbackDatasetFormatError(f"line {line_number} must be a JSON object")
        line_type = payload.get("type")
        if non_empty_lines == 1 and line_type != "DATASET_METADATA":
            raise FeedbackDatasetFormatError("first non-empty line must be DATASET_METADATA")
        if line_type == "DATASET_METADATA":
            if non_empty_lines != 1:
                raise FeedbackDatasetFormatError("DATASET_METADATA must be the first non-empty line")
            if metadata is not None:
                raise FeedbackDatasetFormatError("multiple DATASET_METADATA lines are not supported")
            metadata_lines += 1
            metadata = validate_metadata(payload)
            continue
        if line_type == "DATASET_RECORD":
            if metadata is None:
                raise FeedbackDatasetFormatError("DATASET_RECORD appeared before DATASET_METADATA")
            dataset_record_lines += 1
            if dataset_record_lines > MAX_DATASET_RECORDS:
                raise FeedbackDatasetValidationError("feedback dataset JSONL exceeds maximum dataset records")
            records.append(validate_record_line(payload))
            continue
        raise FeedbackDatasetFormatError(f"unknown feedback dataset JSONL line type: {line_type}")

    if non_empty_lines == 0:
        raise FeedbackDatasetFormatError("feedback dataset JSONL input is empty")
    if metadata is None or metadata_lines != 1:
        raise FeedbackDatasetFormatError("metadata line is required")
    validate_record_count(metadata, dataset_record_lines)
    typed_records = tuple(records)
    source_sha256 = sha256_hex(source_bytes)
    typed_content = feedback_dataset_content_commitment(metadata, typed_records, source_origin)
    return FeedbackDataset(
        metadata=metadata,
        records=typed_records,
        source_sha256=source_sha256,
        typed_content_commitment=typed_content,
        source_origin=source_origin,
        _reader_validation=_validated_dataset_read(source_sha256, typed_content, source_origin),
    )

