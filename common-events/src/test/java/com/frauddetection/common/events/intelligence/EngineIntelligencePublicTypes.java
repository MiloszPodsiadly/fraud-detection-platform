package com.frauddetection.common.events.intelligence;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.annotation.JsonPropertyOrder;

import java.lang.reflect.RecordComponent;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

final class EngineIntelligencePublicTypes {
    private EngineIntelligencePublicTypes() {
    }

    static List<Class<?>> dtos() {
        return List.of(
                EngineIntelligenceSummary.class,
                EngineIntelligenceEngineResult.class,
                EngineIntelligenceComparison.class,
                EngineIntelligenceDiagnosticSignal.class,
                EngineIntelligenceWarningSummary.class
        );
    }

    static List<String> propertyNames(Class<?> type) {
        if (type.isRecord()) {
            return Arrays.stream(type.getRecordComponents()).map(RecordComponent::getName).toList();
        }
        JsonPropertyOrder order = type.getAnnotation(JsonPropertyOrder.class);
        if (order != null) return List.of(order.value());
        return Arrays.stream(type.getDeclaredMethods())
                .filter(method -> method.isAnnotationPresent(JsonProperty.class))
                .map(method -> method.getAnnotation(JsonProperty.class).value())
                .toList();
    }

    static List<String> propertyTypes(Class<?> type) {
        if (type.isRecord()) {
            return Arrays.stream(type.getRecordComponents())
                    .map(component -> component.getGenericType().getTypeName()).toList();
        }
        Map<String, String> properties = Arrays.stream(type.getDeclaredMethods())
                .filter(method -> method.isAnnotationPresent(JsonProperty.class))
                .collect(Collectors.toMap(method -> method.getAnnotation(JsonProperty.class).value(),
                        method -> method.getGenericReturnType().getTypeName()));
        return propertyNames(type).stream().map(properties::get).toList();
    }
}
