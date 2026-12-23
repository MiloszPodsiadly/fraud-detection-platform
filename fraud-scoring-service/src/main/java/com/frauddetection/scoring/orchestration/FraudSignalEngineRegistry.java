package com.frauddetection.scoring.orchestration;

import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract.ExecutionPhase;
import com.frauddetection.scoring.engine.FraudEngineDescriptor;
import com.frauddetection.scoring.engine.FraudSignalEngine;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Objects;

public final class FraudSignalEngineRegistry {
    public static final String RULES_PRIMARY_ENGINE_ID = FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID;
    public static final String PYTHON_ML_PRIMARY_ENGINE_ID = FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID;
    public static final String VELOCITY_PRIMARY_ENGINE_ID = FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID;
    public static final String DEVICE_PRIMARY_ENGINE_ID = FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID;

    private static final List<String> KNOWN_ENGINE_ORDER = FraudEngineIdentityContract.engineOrder();

    private final List<RegisteredEngine> engines;

    public FraudSignalEngineRegistry(List<FraudSignalEngine> engines) {
        Objects.requireNonNull(engines, "engines is required");
        List<RegisteredEngine> registeredEngines = new ArrayList<>();
        List<String> engineIds = new ArrayList<>();
        for (FraudSignalEngine engine : engines) {
            if (engine == null) {
                throw new IllegalArgumentException("ENGINE_REGISTRY_NULL_ENGINE");
            }
            FraudEngineDescriptor descriptor = descriptorFor(engine);
            String engineId = descriptor.engineId();
            if (!KNOWN_ENGINE_ORDER.contains(engineId)) {
                throw new IllegalArgumentException("ENGINE_REGISTRY_UNKNOWN_ENGINE_ID");
            }
            if (!FraudEngineIdentityContract.hasExpectedType(engineId, descriptor.engineType())) {
                throw new IllegalArgumentException("ENGINE_REGISTRY_ENGINE_TYPE_MISMATCH");
            }
            boolean requiredForScoring = FraudEngineIdentityContract.isRequiredScoringExecutionEngineId(engineId);
            if (descriptor.required() && !requiredForScoring) {
                throw new IllegalArgumentException("ENGINE_REGISTRY_OPTIONAL_ENGINE_REQUIRED");
            }
            if (!descriptor.required() && requiredForScoring) {
                throw new IllegalArgumentException("ENGINE_REGISTRY_REQUIRED_ENGINE_NOT_REQUIRED");
            }
            if (engineIds.contains(engineId)) {
                throw new IllegalArgumentException("ENGINE_REGISTRY_DUPLICATE_ENGINE_ID");
            }
            engineIds.add(engineId);
            registeredEngines.add(new RegisteredEngine(engine, descriptor));
        }
        if (!engineIds.contains(RULES_PRIMARY_ENGINE_ID)) {
            throw new IllegalArgumentException("ENGINE_REGISTRY_REQUIRED_ENGINE_MISSING");
        }
        if (!engineIds.contains(PYTHON_ML_PRIMARY_ENGINE_ID)) {
            throw new IllegalArgumentException("ENGINE_REGISTRY_EXPECTED_ENGINE_MISSING");
        }
        registeredEngines.sort(Comparator.comparingInt(engine -> KNOWN_ENGINE_ORDER.indexOf(engine.descriptor().engineId())));
        this.engines = List.copyOf(registeredEngines);
    }

    public List<FraudSignalEngine> orderedEngines() {
        return engines.stream()
                .map(RegisteredEngine::engine)
                .toList();
    }

    /** Returns the canonical phase view of the one registry, preserving catalog order. */
    public List<FraudSignalEngine> enginesForPhase(ExecutionPhase phase) {
        Objects.requireNonNull(phase, "ENGINE_EXECUTION_PHASE_REQUIRED");
        return registeredEnginesForPhase(phase).stream().map(RegisteredEngine::engine).toList();
    }

    List<RegisteredEngine> registeredEnginesForPhase(ExecutionPhase phase) {
        Objects.requireNonNull(phase, "ENGINE_EXECUTION_PHASE_REQUIRED");
        return engines.stream()
                .filter(engine -> FraudEngineIdentityContract.engineDefinitionFor(engine.descriptor().engineId())
                        .map(definition -> definition.executionPhase() == phase)
                        .orElse(false))
                .toList();
    }

    List<RegisteredEngine> registeredEngines() {
        return engines;
    }

    List<String> registeredEngineIds() {
        return engines.stream().map(engine -> engine.descriptor().engineId()).toList();
    }

    private FraudEngineDescriptor descriptorFor(FraudSignalEngine engine) {
        FraudEngineDescriptor descriptor;
        try {
            descriptor = engine.descriptor();
        } catch (RuntimeException exception) {
            throw new IllegalArgumentException("ENGINE_REGISTRY_INVALID_DESCRIPTOR");
        }
        if (descriptor == null) {
            throw new IllegalArgumentException("ENGINE_REGISTRY_NULL_DESCRIPTOR");
        }
        if (descriptor.engineId().isBlank()) {
            throw new IllegalArgumentException("ENGINE_REGISTRY_BLANK_ENGINE_ID");
        }
        return descriptor;
    }

    record RegisteredEngine(FraudSignalEngine engine, FraudEngineDescriptor descriptor) {
    }
}
