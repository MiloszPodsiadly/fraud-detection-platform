package com.frauddetection.scoring.config;

import org.springframework.beans.factory.InitializingBean;

import java.util.Objects;

public final class EngineIntelligenceRuntimeConfigurationValidator implements InitializingBean {
    private final DeviceRiskEngineProperties deviceRiskEngineProperties;

    public EngineIntelligenceRuntimeConfigurationValidator(DeviceRiskEngineProperties deviceRiskEngineProperties) {
        this.deviceRiskEngineProperties = Objects.requireNonNull(deviceRiskEngineProperties,
                "deviceRiskEngineProperties is required");
    }

    @Override
    public void afterPropertiesSet() {
        if (deviceRiskEngineProperties.enabled()) {
            throw new IllegalStateException(DeviceRiskEngineProperties.PROPERTY_NAME
                    + " requires independently authenticated occurrence ownership and a verifiable evidence binding "
                    + "contract");
        }
    }
}
