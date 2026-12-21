from __future__ import annotations

from dataclasses import dataclass, field, fields, is_dataclass
from enum import Enum
import math

from offline_evaluation.feedback_dataset_evaluation.artifact_integrity import is_lowercase_sha256, sha256_hex
from offline_evaluation.json_contract import dumps_strict_json


class DatasetSourceOrigin(str, Enum):
    UNVERIFIED_EXTERNAL = "UNVERIFIED_EXTERNAL"
    SYNTHETIC_FIXTURE = "SYNTHETIC_FIXTURE"


_DATASET_READER_VALIDATION_TOKEN = object()


@dataclass(frozen=True)
class _DatasetReaderValidation:
    source_sha256: str
    typed_content_commitment: str
    source_origin: DatasetSourceOrigin
    _token: object = field(repr=False, compare=False)

    def __post_init__(self) -> None:
        if (
            self._token is not _DATASET_READER_VALIDATION_TOKEN
            or not is_lowercase_sha256(self.source_sha256)
            or not is_lowercase_sha256(self.typed_content_commitment)
            or not isinstance(self.source_origin, DatasetSourceOrigin)
        ):
            raise ValueError("feedback dataset reader validation is invalid")


def _validated_dataset_read(
    source_sha256: str,
    typed_content_commitment: str,
    source_origin: DatasetSourceOrigin,
) -> _DatasetReaderValidation:
    return _DatasetReaderValidation(
        source_sha256,
        typed_content_commitment,
        source_origin,
        _DATASET_READER_VALIDATION_TOKEN,
    )


@dataclass(frozen=True)
class FeedbackDatasetMetadata:
    dataset_version: str
    built_at: str
    time_basis: str
    from_inclusive: str | None
    to_inclusive: str | None
    raw_rows_read: int
    records_returned: int
    excluded_unresolved_count: int
    excluded_governance_review_count: int
    skipped_missing_required_field_count: int
    skipped_invalid_source_record_count: int
    truncated: bool
    failure_reason: str

    def as_report_dict(self) -> dict[str, object]:
        return {
            "builtAt": self.built_at,
            "datasetVersion": self.dataset_version,
            "excludedGovernanceReviewCount": self.excluded_governance_review_count,
            "excludedUnresolvedCount": self.excluded_unresolved_count,
            "failureReason": self.failure_reason,
            "fromInclusive": self.from_inclusive,
            "rawRowsRead": self.raw_rows_read,
            "recordsReturned": self.records_returned,
            "skippedInvalidSourceRecordCount": self.skipped_invalid_source_record_count,
            "skippedMissingRequiredFieldCount": self.skipped_missing_required_field_count,
            "timeBasis": self.time_basis,
            "toInclusive": self.to_inclusive,
            "truncated": self.truncated,
        }


@dataclass(frozen=True)
class FeedbackDatasetRecord:
    dataset_version: str
    evaluation_record_id: str
    transaction_reference: str
    feedback_label: str
    evaluation_label: str
    decision_reason_codes: tuple[str, ...]
    feedback_created_at: str
    fraud_score: float | None
    risk_level: str | None
    alert_recommended: bool | None
    engine_intelligence_status: str | None
    agreement_status: str | None
    risk_mismatch_status: str | None
    score_delta_bucket: str | None
    rules_evidence_status: str
    rules_risk_level: str | None
    ml_prediction_evidence_status: str
    ml_prediction_evidence_resolution_provenance: str | None
    ml_prediction_evidence_omission_reason: str | None
    ml_prediction_score: float | None
    ml_prediction_risk_level: str | None
    ml_prediction_executed_at: str | None
    ml_model_name: str | None
    ml_model_version: str | None
    ml_feature_contract_version: str | None
    ml_model_artifact_sha256: str | None
    analyst_recommendation_status: str | None
    analyst_recommendation: str | None
    analyst_recommendation_version: str | None
    analyst_recommendation_generated_at: str | None
    analyst_recommendation_reason_codes: tuple[str, ...]
    scored_at: str | None
    transaction_timestamp: str | None

    @property
    def is_positive_class(self) -> bool:
        return self.evaluation_label == "POSITIVE_FRAUD"

    @property
    def is_negative_class(self) -> bool:
        return self.evaluation_label == "NEGATIVE_LEGITIMATE"

    @property
    def bounded_feedback_outcome(self) -> str:
        return "positive_class" if self.is_positive_class else "negative_class"


@dataclass(frozen=True)
class FeedbackDataset:
    metadata: FeedbackDatasetMetadata
    records: tuple[FeedbackDatasetRecord, ...]
    source_sha256: str
    typed_content_commitment: str
    source_origin: DatasetSourceOrigin
    _reader_validation: _DatasetReaderValidation = field(repr=False, compare=False)

    def __post_init__(self) -> None:
        if not isinstance(self.metadata, FeedbackDatasetMetadata):
            raise ValueError("feedback dataset metadata is invalid")
        if not isinstance(self.records, (tuple, list)) or any(
            not isinstance(record, FeedbackDatasetRecord) for record in self.records
        ):
            raise ValueError("feedback dataset records are invalid")
        records = tuple(self.records)
        object.__setattr__(self, "records", records)
        if not isinstance(self.source_origin, DatasetSourceOrigin):
            raise ValueError("feedback dataset source origin is invalid")
        if not is_lowercase_sha256(self.typed_content_commitment):
            raise ValueError("feedback dataset typed content commitment is invalid")
        if self.typed_content_commitment != feedback_dataset_content_commitment(
            self.metadata,
            records,
            self.source_origin,
        ):
            raise ValueError("feedback dataset typed content commitment does not match parsed content")
        if not isinstance(self._reader_validation, _DatasetReaderValidation) or (
            self._reader_validation.source_sha256 != self.source_sha256
            or self._reader_validation.typed_content_commitment != self.typed_content_commitment
            or self._reader_validation.source_origin != self.source_origin
        ):
            raise ValueError("feedback dataset does not match reader-validated source")


def feedback_dataset_content_commitment(
    metadata: FeedbackDatasetMetadata,
    records: tuple[FeedbackDatasetRecord, ...] | list[FeedbackDatasetRecord],
    source_origin: DatasetSourceOrigin = DatasetSourceOrigin.UNVERIFIED_EXTERNAL,
) -> str:
    if not isinstance(source_origin, DatasetSourceOrigin):
        raise ValueError("feedback dataset source origin is invalid")
    canonical_content = {
        "metadata": _canonical_dataset_value(metadata),
        "records": _canonical_dataset_value(tuple(records)),
        "sourceOrigin": source_origin.value,
    }
    serialized = dumps_strict_json(canonical_content, sort_keys=True, separators=(",", ":"))
    return sha256_hex(serialized.encode("utf-8"))


def _canonical_dataset_value(value: object) -> object:
    if is_dataclass(value):
        return {item.name: _canonical_dataset_value(getattr(value, item.name)) for item in fields(value)}
    if isinstance(value, float):
        if not math.isfinite(value):
            raise ValueError("feedback dataset content contains a non-finite number")
        return {"floatHex": value.hex()}
    if isinstance(value, (tuple, list)):
        return [_canonical_dataset_value(item) for item in value]
    if value is None or type(value) in (str, bool, int):
        return value
    raise ValueError("feedback dataset content contains an unsupported value")

