package com.frauddetection.alert.security.config;

import tools.jackson.databind.ObjectMapper;
import com.frauddetection.alert.api.SubmitAnalystDecisionRequest;
import com.frauddetection.alert.api.SubmitAnalystDecisionResponse;
import com.frauddetection.alert.api.SubmitDecisionOperationStatus;
import com.frauddetection.alert.api.FraudCaseResponse;
import com.frauddetection.alert.api.UpdateFraudCaseRequest;
import com.frauddetection.alert.api.UpdateFraudCaseResponse;
import com.frauddetection.alert.assistant.AnalystCaseSummaryUseCase;
import com.frauddetection.alert.audit.AuditAction;
import com.frauddetection.alert.audit.AuditDegradationEventDocument;
import com.frauddetection.alert.audit.AuditEventController;
import com.frauddetection.alert.audit.read.ReadAccessEndpointCategory;
import com.frauddetection.alert.audit.read.SensitiveReadAuditService;
import com.frauddetection.alert.audit.AuditEventReadResponse;
import com.frauddetection.alert.audit.AuditEventReadService;
import com.frauddetection.alert.audit.AuditDegradationController;
import com.frauddetection.alert.audit.AuditDegradationService;
import com.frauddetection.alert.audit.AuditIntegrityController;
import com.frauddetection.alert.audit.AuditIntegrityResponse;
import com.frauddetection.alert.audit.AuditIntegrityService;
import com.frauddetection.alert.audit.AuditOutcome;
import com.frauddetection.alert.audit.AuditResourceType;
import com.frauddetection.alert.audit.AuditService;
import com.frauddetection.alert.audit.AuditTrustAttestationController;
import com.frauddetection.alert.audit.AuditTrustAttestationResponse;
import com.frauddetection.alert.audit.AuditTrustAttestationService;
import com.frauddetection.alert.audit.AuditTrustLevel;
import com.frauddetection.alert.audit.read.ReadAccessAuditService;
import com.frauddetection.alert.audit.read.SensitiveReadAuditSliceTestConfiguration;
import com.frauddetection.alert.audit.external.AuditEvidenceExportController;
import com.frauddetection.alert.audit.external.AuditEvidenceExportResponse;
import com.frauddetection.alert.audit.external.AuditEvidenceExportService;
import com.frauddetection.alert.audit.external.AuditTrustAuthorityClient;
import com.frauddetection.alert.audit.external.AuditTrustAuthorityKey;
import com.frauddetection.alert.audit.external.AuditTrustKeysController;
import com.frauddetection.alert.audit.external.ExternalAuditAnchorSink;
import com.frauddetection.alert.audit.external.ExternalAuditAnchorCoverageResponse;
import com.frauddetection.alert.audit.external.ExternalAuditCoverageRateLimiter;
import com.frauddetection.alert.audit.external.ExternalDurabilityGuarantee;
import com.frauddetection.alert.audit.external.ExternalImmutabilityLevel;
import com.frauddetection.alert.audit.external.ExternalAuditIntegrityController;
import com.frauddetection.alert.audit.external.ExternalAuditIntegrityResponse;
import com.frauddetection.alert.audit.external.ExternalAuditIntegrityService;
import com.frauddetection.alert.audit.external.ExternalWitnessCapabilities;
import com.frauddetection.alert.audit.external.ExternalWitnessTimestampType;
import com.frauddetection.alert.controller.AlertController;
import com.frauddetection.alert.controller.FraudCaseController;
import com.frauddetection.alert.controller.ScoredTransactionController;
import com.frauddetection.alert.domain.FraudCaseStatus;
import com.frauddetection.alert.domain.ScoringOccurrenceOwnership;
import com.frauddetection.alert.engineintelligence.api.EngineIntelligenceFeedbackPage;
import com.frauddetection.alert.engineintelligence.api.EngineIntelligenceFeedbackReadController;
import com.frauddetection.alert.engineintelligence.api.EngineIntelligenceFeedbackReadModel;
import com.frauddetection.alert.engineintelligence.api.EngineIntelligenceFeedbackReadQueryPolicy;
import com.frauddetection.alert.engineintelligence.api.EngineIntelligenceFeedbackReadService;
import com.frauddetection.alert.engineintelligence.api.EngineIntelligenceReadController;
import com.frauddetection.alert.engineintelligence.api.EngineIntelligenceReadModel;
import com.frauddetection.alert.engineintelligence.api.EngineIntelligenceReadService;
import com.frauddetection.alert.exception.AlertServiceExceptionHandler;
import com.frauddetection.alert.governance.audit.GovernanceAdvisoryController;
import com.frauddetection.alert.governance.audit.GovernanceAdvisoryAnalyticsResponse;
import com.frauddetection.alert.governance.audit.GovernanceAdvisoryListResponse;
import com.frauddetection.alert.governance.audit.GovernanceAdvisoryProjectionService;
import com.frauddetection.alert.governance.audit.GovernanceAuditController;
import com.frauddetection.alert.governance.audit.GovernanceAuditDecision;
import com.frauddetection.alert.governance.audit.GovernanceAuditEventResponse;
import com.frauddetection.alert.governance.audit.GovernanceAuditService;
import com.frauddetection.alert.governance.audit.GovernanceEventVerificationController;
import com.frauddetection.alert.governance.audit.GovernanceEventVerificationService;
import com.frauddetection.alert.governance.modelpolicy.PolicyGovernanceController;
import com.frauddetection.alert.governance.modelpolicy.PolicySecurityActorController;
import com.frauddetection.alert.governance.modelpromotion.PolicySecurityOperationsController;
import com.frauddetection.alert.governance.modelpromotion.PolicyTrustAdministrationController;
import com.frauddetection.alert.governance.modelpromotion.PolicyTrustChangeService;
import com.frauddetection.alert.governance.modelpromotion.PolicyTrustRegistrySnapshotService;
import org.springframework.data.mongodb.core.MongoTemplate;
import com.frauddetection.alert.governance.modelpolicy.PolicyCredentialEnrollmentGrantController;
import com.frauddetection.alert.governance.modelpolicy.PolicyCredentialEnrollmentGrantService;
import com.frauddetection.alert.governance.modelpolicy.PolicyCredentialGrantReviewService;
import com.frauddetection.alert.governance.modelpolicy.PolicyGovernanceService;
import com.frauddetection.alert.governance.modelpolicy.PolicyWebAuthnService;
import com.frauddetection.alert.governance.modelpolicy.PolicyPublicationStatusController;
import com.frauddetection.alert.governance.modelpolicy.PolicyPublicationStatusService;
import com.frauddetection.alert.governance.modelpolicy.PolicyPublicationRecoveryController;
import com.frauddetection.alert.governance.modelpromotion.PolicyPublicationRecoveryService;
import com.frauddetection.alert.governance.modelpromotion.OnlinePolicyApproverDirectoryController;
import com.frauddetection.alert.governance.modelpromotion.OnlinePolicyApproverDirectory;
import com.frauddetection.alert.security.authorization.ModelPolicyAuthority;
import com.frauddetection.alert.mapper.AlertResponseMapper;
import com.frauddetection.alert.mapper.EngineIntelligenceResponseMapper;
import com.frauddetection.alert.mapper.FraudCaseResponseMapper;
import com.frauddetection.alert.mapper.ScoredTransactionResponseMapper;
import com.frauddetection.alert.observability.AlertServiceMetrics;
import com.frauddetection.alert.outbox.OutboxBacklogResponse;
import com.frauddetection.alert.outbox.OutboxRecoveryController;
import com.frauddetection.alert.outbox.OutboxRecoveryRunResponse;
import com.frauddetection.alert.outbox.OutboxRecoveryService;
import com.frauddetection.alert.outbox.FraudAlertOutboxRecoveryService;
import com.frauddetection.alert.outbox.OutboxRecordResponse;
import com.frauddetection.alert.outbox.TransactionalOutboxRecordDocument;
import com.frauddetection.alert.outbox.TransactionalOutboxRuntimeReadiness;
import com.frauddetection.alert.outbox.TransactionalOutboxStatus;
import com.frauddetection.alert.persistence.AlertRepository;
import com.frauddetection.alert.persistence.FraudCaseDocument;
import com.frauddetection.alert.regulated.RegulatedMutationRecoveryBacklogResponse;
import com.frauddetection.alert.regulated.RegulatedMutationCommandInspectionResponse;
import com.frauddetection.alert.regulated.RegulatedMutationInspectionRateLimiter;
import com.frauddetection.alert.regulated.RegulatedMutationRecoveryController;
import com.frauddetection.alert.regulated.RegulatedMutationRecoveryRunResponse;
import com.frauddetection.alert.regulated.RegulatedMutationRecoveryService;
import com.frauddetection.alert.security.auth.AnalystAuthenticationFactory;
import com.frauddetection.alert.security.auth.DemoAuthHeaderParser;
import com.frauddetection.alert.security.auth.DemoAuthHeaders;
import com.frauddetection.alert.security.authorization.AnalystAuthority;
import com.frauddetection.alert.security.authorization.AnalystRole;
import com.frauddetection.alert.security.error.ApiAccessDeniedHandler;
import com.frauddetection.alert.security.error.ApiAuthenticationEntryPoint;
import com.frauddetection.alert.security.error.SecurityErrorResponseWriter;
import com.frauddetection.alert.security.principal.AnalystPrincipal;
import com.frauddetection.alert.security.principal.CurrentAnalystUser;
import com.frauddetection.alert.service.AlertManagementUseCase;
import com.frauddetection.alert.fraudcase.FraudCaseManagementService;
import com.frauddetection.alert.service.ScoredTransactionSearchCriteria;
import com.frauddetection.alert.service.ScoredTransactionSearchResult;
import com.frauddetection.alert.service.ScoredTransactionSearchPolicy;
import com.frauddetection.alert.service.TransactionMonitoringUseCase;
import com.frauddetection.alert.system.trustlevel.api.SystemTrustLevelController;
import com.frauddetection.alert.system.trustlevel.application.SystemTrustLevel;
import com.frauddetection.alert.system.trustlevel.application.SystemTrustLevelService;
import com.frauddetection.alert.trust.TrustIncidentController;
import com.frauddetection.alert.trust.TrustIncidentResponse;
import com.frauddetection.alert.trust.TrustIncidentService;
import com.frauddetection.alert.trust.TrustIncidentSummary;
import com.frauddetection.alert.trust.TrustIncidentPreviewRateLimiter;
import com.frauddetection.alert.trust.TrustSignalCollector;
import com.frauddetection.common.events.enums.AlertStatus;
import com.frauddetection.common.events.enums.AnalystDecision;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.context.annotation.Import;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.Pageable;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.mockito.ArgumentMatchers.any;
import static com.frauddetection.alert.regulated.RegulatedMutationInspectionTestFixtures.currentInspection;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.oidcLogin;
import static org.hamcrest.Matchers.containsString;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest({
        AlertController.class,
        FraudCaseController.class,
        ScoredTransactionController.class,
        EngineIntelligenceFeedbackReadController.class,
        EngineIntelligenceReadController.class,
        AuditEventController.class,
        AuditIntegrityController.class,
        ExternalAuditIntegrityController.class,
        AuditEvidenceExportController.class,
        AuditTrustAttestationController.class,
        AuditTrustKeysController.class,
        AuditDegradationController.class,
        RegulatedMutationRecoveryController.class,
        OutboxRecoveryController.class,
        TrustIncidentController.class,
        SystemTrustLevelController.class,
        GovernanceAdvisoryController.class,
        GovernanceAuditController.class,
        GovernanceEventVerificationController.class,
        com.frauddetection.alert.governance.audit.GovernanceEventAuditRecoveryController.class,
        PolicyGovernanceController.class,
        PolicySecurityActorController.class,
        PolicySecurityOperationsController.class,
        PolicyTrustAdministrationController.class,
        OnlinePolicyApproverDirectoryController.class,
        PolicyCredentialEnrollmentGrantController.class,
        PolicyPublicationStatusController.class,
        PolicyPublicationRecoveryController.class
})
@Import({
        AlertSecurityConfig.class,
        DemoAuthSecurityConfig.class,
        AnalystAuthenticationFactory.class,
        DemoAuthHeaderParser.class,
        ApiAuthenticationEntryPoint.class,
        ApiAccessDeniedHandler.class,
        SecurityErrorResponseWriter.class,
        SecurityDeniedAccessTelemetrySliceTestConfig.class,
        SensitiveReadAuditSliceTestConfiguration.class,
        AlertResponseMapper.class,
        FraudCaseResponseMapper.class,
        ScoredTransactionResponseMapper.class,
        EngineIntelligenceResponseMapper.class,
        ScoredTransactionSearchPolicy.class,
        EngineIntelligenceFeedbackReadQueryPolicy.class,
        AlertServiceExceptionHandler.class
})
@ActiveProfiles("test")
@TestPropertySource(properties = "app.security.demo-auth.enabled=true")
class AlertSecurityConfigTest {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @MockitoBean
    private AlertManagementUseCase alertManagementUseCase;

    @MockitoBean
    private AnalystCaseSummaryUseCase analystCaseSummaryUseCase;

    @MockitoBean
    private FraudCaseManagementService fraudCaseManagementService;

    @MockitoBean
    private TransactionMonitoringUseCase transactionMonitoringUseCase;

    @MockitoBean
    private EngineIntelligenceReadService engineIntelligenceReadService;

    @MockitoBean
    private EngineIntelligenceFeedbackReadService engineIntelligenceFeedbackReadService;

    @MockitoBean
    private AlertServiceMetrics alertServiceMetrics;

    @MockitoBean
    private AuditEventReadService auditEventReadService;

    @MockitoBean
    private SensitiveReadAuditService sensitiveReadAuditService;

    @MockitoBean
    private SystemTrustLevelService systemTrustLevelService;

    @MockitoBean
    private AuditIntegrityService auditIntegrityService;

    @MockitoBean
    private ExternalAuditIntegrityService externalAuditIntegrityService;

    @MockitoBean
    private ExternalAuditCoverageRateLimiter externalAuditCoverageRateLimiter;

    @MockitoBean
    private AuditEvidenceExportService auditEvidenceExportService;

    @MockitoBean
    private AuditTrustAttestationService auditTrustAttestationService;

    @MockitoBean
    private AuditTrustAuthorityClient auditTrustAuthorityClient;

    @MockitoBean
    private AuditDegradationService auditDegradationService;

    @MockitoBean
    private RegulatedMutationRecoveryService regulatedMutationRecoveryService;

    @MockitoBean
    private OutboxRecoveryService outboxRecoveryService;

    @MockitoBean
    private FraudAlertOutboxRecoveryService fraudAlertOutboxRecoveryService;

    @MockitoBean
    private TransactionalOutboxRuntimeReadiness outboxRuntimeReadiness;

    @MockitoBean
    private TrustIncidentService trustIncidentService;

    @MockitoBean
    private TrustSignalCollector trustSignalCollector;

    @MockitoBean
    private TrustIncidentPreviewRateLimiter trustIncidentPreviewRateLimiter;

    @MockitoBean
    private RegulatedMutationInspectionRateLimiter regulatedMutationInspectionRateLimiter;

    @MockitoBean
    private ReadAccessAuditService readAccessAuditService;

    @MockitoBean
    private AuditService auditService;

    @MockitoBean
    private ExternalAuditAnchorSink externalAuditAnchorSink;

    @MockitoBean
    private CurrentAnalystUser currentAnalystUser;

    @MockitoBean
    private AlertRepository alertRepository;

    @MockitoBean
    private GovernanceAuditService governanceAuditService;

    @MockitoBean
    private GovernanceEventVerificationService governanceEventVerificationService;

    @MockitoBean
    private com.frauddetection.alert.governance.audit.AuditChainRangeVerificationService auditChainRangeVerificationService;

    @MockitoBean
    private com.frauddetection.alert.audit.outbox.WriteActionAuditOutboxRecoveryService auditOutboxRecoveryService;

    @MockitoBean
    private GovernanceAdvisoryProjectionService governanceAdvisoryProjectionService;

    @MockitoBean
    private PolicyGovernanceService policyGovernanceService;

    @MockitoBean
    private PolicyWebAuthnService policyWebAuthnService;

    @MockitoBean
    private PolicyCredentialEnrollmentGrantService policyCredentialEnrollmentGrantService;

    @MockitoBean
    private PolicyCredentialGrantReviewService policyCredentialGrantReviewService;

    @MockitoBean
    private PolicyPublicationStatusService policyPublicationStatusService;

    @MockitoBean
    private PolicyPublicationRecoveryService policyPublicationRecoveryService;

    @MockitoBean
    private OnlinePolicyApproverDirectory onlinePolicyApproverDirectory;

    @MockitoBean
    private PolicyTrustChangeService policyTrustChangeService;

    @MockitoBean
    private PolicyTrustRegistrySnapshotService policyTrustRegistrySnapshotService;

    @MockitoBean
    private MongoTemplate policySecurityMongoTemplate;

    @Test
    void policyRoutesRequireSeparatePolicyMandate() throws Exception {
        mockMvc.perform(get("/api/v1/governance/model-policies"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/v1/governance/model-policies").with(demoUser("FRAUD_OPS_ADMIN")))
                .andExpect(status().isForbidden());
        mockMvc.perform(post("/api/v1/governance/model-policies/proposal-1/review")
                        .with(demoUser("REVIEWER")).contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/v1/governance/model-policies")
                        .with(policyActor(ModelPolicyAuthority.READ)))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/governance/model-policies/proposal-1/history")
                        .with(policyActor(ModelPolicyAuthority.READ)))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/v1/governance/model-policies/proposal-1/history")
                        .with(policyActor(ModelPolicyAuthority.AUDIT_READ)))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/governance/audit/commitments/TRUST_CHANGE/event-1")
                        .with(policyActor(ModelPolicyAuthority.READ)))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/v1/governance/audit/commitments/TRUST_CHANGE/event-1")
                        .with(policyActor(ModelPolicyAuthority.AUDIT_READ)))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/governance/audit/recovery")
                        .with(demoUser("FRAUD_OPS_ADMIN")))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/v1/governance/audit/recovery")
                        .with(demoUser("REVIEWER")))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/v1/governance/audit/recovery")
                        .with(policyActor(ModelPolicyAuthority.AUDIT_READ)))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/v1/governance/audit/recovery/history")
                        .with(policyActor(ModelPolicyAuthority.AUDIT_READ, ModelPolicyAuthority.PRODUCTION)))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/v1/governance/audit/recovery/history")
                        .with(policyActor(ModelPolicyAuthority.AUDIT_RECOVER, ModelPolicyAuthority.AUDIT_READ,
                                ModelPolicyAuthority.PRODUCTION)))
                .andExpect(status().isOk());
        mockMvc.perform(post("/api/v1/governance/audit/commitments/POLICY_GOVERNANCE/event-1/recovery")
                        .with(policyActor(ModelPolicyAuthority.AUDIT_READ, ModelPolicyAuthority.PRODUCTION))
                        .contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/v1/governance/model-policies/proposal-1/unexpected")
                        .with(policyActor(ModelPolicyAuthority.READ)))
                .andExpect(status().isForbidden());
    }

    @Test
    void trustAdministrationRequiresDedicatedMandatesNotFraudOps() throws Exception {
        mockMvc.perform(get("/api/v1/governance/policy-trust/registries")
                        .with(demoUser("FRAUD_OPS_ADMIN")))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/v1/governance/policy-security/me")
                        .with(demoUser("FRAUD_OPS_ADMIN")))
                .andExpect(status().isForbidden());
        mockMvc.perform(post("/api/v1/governance/policy-trust/requests/challenges")
                        .with(policyActor(ModelPolicyAuthority.TRUST_READ))
                        .contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isForbidden());
        mockMvc.perform(post("/api/v1/governance/policy-trust/requests/change-1/reviews/challenges")
                        .with(policyActor(ModelPolicyAuthority.TRUST_REQUEST))
                        .contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isForbidden());
    }

    @Test
    void unavailableOperationsDiagnosticsNeverReportReady() throws Exception {
        mockMvc.perform(get("/api/v1/governance/policy-security/operations")
                        .with(oidcLogin().idToken(token -> token.issuer("https://issuer.example")
                                        .subject("security-operator"))
                                .authorities(new SimpleGrantedAuthority(ModelPolicyAuthority.TRUST_READ))))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/v1/governance/policy-security/operations")
                        .with(oidcLogin().idToken(token -> token.issuer("https://issuer.example")
                                        .subject("security-operator"))
                                .authorities(new SimpleGrantedAuthority(ModelPolicyAuthority.TRUST_READ),
                                        new SimpleGrantedAuthority(ModelPolicyAuthority.PRODUCTION))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.mongoTransactionReadiness").value("UNKNOWN"))
                .andExpect(jsonPath("$.trustRegistryConsistency").value("UNKNOWN"));
    }

    @Test
    void policyWebAuthnActionsRequireOidcLoginEvenWithPolicyAuthorities() throws Exception {
        mockMvc.perform(post("/api/v1/governance/model-policies/webauthn/registrations")
                        .with(policyActor(ModelPolicyAuthority.CREDENTIAL_ENROLL))
                        .contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isForbidden());
        mockMvc.perform(post("/api/v1/governance/model-policies/proposal-1/submit")
                        .with(policyActor(ModelPolicyAuthority.SUBMIT))
                        .contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isForbidden());
        mockMvc.perform(post("/api/v1/governance/model-policies/proposal-1/submit/challenges")
                        .with(policyActor(ModelPolicyAuthority.SUBMIT))
                        .contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isForbidden());
    }

    @Test
    void policyCredentialEnrollmentAcceptsOidcSessionWithExplicitMandate() throws Exception {
        when(policyWebAuthnService.startRegistration(any(), any())).thenReturn(
                new PolicyWebAuthnService.CeremonyOptions("registration:test", "{}",
                        Instant.parse("2026-11-01T10:02:00Z")));
        mockMvc.perform(post("/api/v1/governance/model-policies/webauthn/registrations")
                        .contentType(MediaType.APPLICATION_JSON).content("{\"grantToken\":\"test\"}")
                        .with(oidcLogin().idToken(token -> token.issuer("https://issuer.example")
                                        .subject("policy-operator"))
                                .authorities(new SimpleGrantedAuthority(ModelPolicyAuthority.CREDENTIAL_ENROLL))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.challengeId").value("registration:test"));
    }

    @BeforeEach
    void allowCoverageRateLimit() {
        SystemTrustLevel trustLevel = mock(SystemTrustLevel.class);
        when(trustLevel.witnessStatus()).thenReturn("PROVIDER_CAPABILITY_VERIFIED");
        when(systemTrustLevelService.trustLevel()).thenReturn(trustLevel);
        when(externalAuditCoverageRateLimiter.allow(any(), anyInt())).thenReturn(true);
        when(regulatedMutationInspectionRateLimiter.allow(any())).thenReturn(true);
        when(trustIncidentPreviewRateLimiter.allow(any())).thenReturn(true);
        when(trustSignalCollector.collect()).thenReturn(List.of());
        when(trustIncidentService.listOpen()).thenReturn(List.of());
        when(trustIncidentService.summary()).thenReturn(TrustIncidentSummary.empty());
        TrustIncidentResponse incident = new TrustIncidentResponse(
                "incident-1",
                "OUTBOX_TERMINAL_FAILURE",
                "CRITICAL",
                "transactional_outbox",
                "fingerprint",
                "OPEN",
                Instant.parse("2026-05-02T10:00:00Z"),
                Instant.parse("2026-05-02T10:00:00Z"),
                1,
                List.of("outbox:event-1"),
                null,
                null,
                null,
                null,
                null,
                null,
                null
        );
        when(trustIncidentService.acknowledge(eq("incident-1"), any(), any(), any())).thenReturn(incident);
        when(trustIncidentService.resolve(eq("incident-1"), any(), any(), any())).thenReturn(incident);
    }

    @Test
    void shouldReturn401WhenAuthenticationIsMissingForAnalystEndpoints() throws Exception {
        mockMvc.perform(get("/api/v1/alerts"))
                .andExpect(status().isUnauthorized())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(jsonPath("$.status").value(401))
                .andExpect(jsonPath("$.error").value("Unauthorized"))
                .andExpect(jsonPath("$.details[0]").value("reason:missing_credentials"))
                .andExpect(jsonPath("$.message").value("Authentication is required."));
        mockMvc.perform(get("/api/v1/alerts/alert-1"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/v1/alerts/alert-1/assistant-summary"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(post("/api/v1/alerts/alert-1/decision")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(submitDecisionRequest())))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/v1/fraud-cases/case-1"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/v1/fraud-cases/case-1"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(patch("/api/v1/fraud-cases/case-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(updateFraudCaseRequest())))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/v1/transactions/scored"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/v1/transactions/scored/txn-1"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/v1/audit/events"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/v1/audit/integrity"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/v1/audit/integrity/external"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/v1/audit/integrity/external/coverage"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/v1/audit/evidence/export"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/v1/audit/trust/attestation"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/v1/audit/trust/keys"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/v1/audit/degradations"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(post("/api/v1/audit/degradations/audit-1/resolve")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"reason\":\"verified\"}"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(post("/api/v1/regulated-mutations/recover"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/v1/regulated-mutations/recovery/backlog"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/v1/outbox/recovery/backlog"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(post("/api/v1/outbox/recovery/run"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(post("/api/v1/outbox/event-1/resolve-confirmation")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"resolution\":\"PUBLISHED\",\"evidence_reference\":{\"type\":\"BROKER_OFFSET\",\"reference\":\"topic=fraud-decisions,partition=0,offset=42\",\"verified_at\":\"2026-05-02T10:00:00Z\",\"verified_by\":\"ops-admin\"}}"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/v1/trust/incidents"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/v1/trust/incidents/signals/preview"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(post("/api/v1/trust/incidents/incident-1/ack")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(post("/api/v1/trust/incidents/incident-1/resolve")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"reason\":\"verified\",\"false_positive\":false,\"resolution_evidence\":{\"type\":\"RUNBOOK_STEP\",\"reference\":\"runbook-1\",\"verified_at\":\"2026-05-02T10:00:00Z\",\"verified_by\":\"ops-admin\"}}"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/v1/regulated-mutations/by-command/mutation-1"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/v1/regulated-mutations/by-idempotency-hash/96e6f95f0d3c51986336fb4eb7074b28ba1a765241b3853b779a0731b69a535b"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/system/trust-level"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/governance/advisories"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/governance/advisories/analytics"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/governance/advisories/advisory-1"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/governance/advisories/advisory-1/audit"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(post("/governance/advisories/advisory-1/audit")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"decision\":\"ACKNOWLEDGED\"}"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void shouldApplySecurityBeforeOutboxRuntimeReadiness() throws Exception {
        mockMvc.perform(post("/api/v1/outbox/recovery/run"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(post("/api/v1/outbox/event-1/resolve-confirmation")
                        .contentType(MediaType.APPLICATION_JSON)
                        .header("X-Idempotency-Key", "outbox-security-before-readiness")
                        .content("{\"resolution\":\"PUBLISHED\",\"reason\":\"verified\",\"evidence_reference\":{\"type\":\"BROKER_OFFSET\",\"reference\":\"offset=42\",\"verified_at\":\"2026-05-02T10:00:00Z\",\"verified_by\":\"ops-admin\"}}"))
                .andExpect(status().isUnauthorized());

        verifyNoInteractions(outboxRuntimeReadiness, outboxRecoveryService);
    }

    @Test
    void shouldBlockAuthorizedOutboxMutationsWhileReadinessIsPendingOrFailed() throws Exception {
        doThrow(
                new IllegalStateException("pending internal readiness detail"),
                new IllegalStateException("failed internal readiness detail")
        ).when(outboxRuntimeReadiness).requireReady();

        mockMvc.perform(post("/api/v1/outbox/recovery/run").with(demoUser("FRAUD_OPS_ADMIN")))
                .andExpect(status().isInternalServerError())
                .andExpect(jsonPath("$.message").value("An unexpected error occurred."));
        mockMvc.perform(post("/api/v1/outbox/event-1/resolve-confirmation")
                        .with(demoUser("FRAUD_OPS_ADMIN"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .header("X-Idempotency-Key", "outbox-readiness-blocked")
                        .content("{\"resolution\":\"PUBLISHED\",\"reason\":\"verified\",\"evidence_reference\":{\"type\":\"BROKER_OFFSET\",\"reference\":\"offset=42\",\"verified_at\":\"2026-05-02T10:00:00Z\",\"verified_by\":\"ops-admin\"}}"))
                .andExpect(status().isInternalServerError())
                .andExpect(jsonPath("$.message").value("An unexpected error occurred."));

        verify(outboxRuntimeReadiness, times(2)).requireReady();
        verify(outboxRecoveryService, never()).recoverNow();
        verify(outboxRecoveryService, never()).resolveConfirmation(any(), any(), any(), any());
    }

    @Test
    void shouldAllowAuthorizedOutboxRecoveryAfterReadinessGuardPasses() throws Exception {
        when(outboxRecoveryService.recoverNow()).thenReturn(new OutboxRecoveryRunResponse(1, 0, 0, 1));

        mockMvc.perform(post("/api/v1/outbox/recovery/run").with(demoUser("FRAUD_OPS_ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.publish_attempted").value(1));

        verify(outboxRuntimeReadiness).requireReady();
        verify(outboxRecoveryService).recoverNow();
    }

    @Test
    void shouldReturnStable401BodyForInvalidDemoRoleWithoutLeakingDetails() throws Exception {
        mockMvc.perform(get("/api/v1/alerts").with(demoUser("UNKNOWN_ROLE")))
                .andExpect(status().isUnauthorized())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(jsonPath("$.status").value(401))
                .andExpect(jsonPath("$.error").value("Unauthorized"))
                .andExpect(jsonPath("$.message").value("Authentication is required."))
                .andExpect(jsonPath("$.details[0]").value("reason:invalid_demo_auth"));
    }

    @Test
    void shouldAllowReadOnlyAnalystToListAlerts() throws Exception {
        when(alertManagementUseCase.listAlerts(any(Pageable.class))).thenReturn(new PageImpl<>(List.of()));

        mockMvc.perform(get("/api/v1/alerts").with(demoUser("READ_ONLY_ANALYST")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.content").isArray());
    }

    @Test
    void shouldAllowReadOnlyAnalystToReadScoredTransactions() throws Exception {
        when(transactionMonitoringUseCase.listScoredTransactions(any(Pageable.class))).thenReturn(new PageImpl<>(List.of()));

        mockMvc.perform(get("/api/v1/transactions/scored").with(demoUser("READ_ONLY_ANALYST")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.content").isArray());
    }

    @Test
    void scoredTransactionDetailUsesSameAuthorityAsScoredTransactionRead() throws Exception {
        when(transactionMonitoringUseCase.getScoredTransaction("txn-old"))
                .thenReturn(new com.frauddetection.alert.domain.ScoredTransaction(
                        "txn-old",
                        "customer-1",
                        null,
                        null,
                        null,
                        null,
                        null,
                        0.5d,
                        com.frauddetection.common.events.enums.RiskLevel.MEDIUM,
                        false,
                        List.of(),
                        null,
                        ScoringOccurrenceOwnership.authoritative(
                                "event-txn-old",
                                Instant.parse("2026-06-18T10:00:01Z"),
                                "a".repeat(64)
                        ),
                        com.frauddetection.common.events.intelligence.MlPredictionEvidenceOmissionReason.DIAGNOSTIC_EMISSION_DISABLED
                ));
        when(engineIntelligenceReadService.read("txn-old"))
                .thenReturn(EngineIntelligenceReadModel.notProjected("txn-old"));

        mockMvc.perform(get("/api/v1/transactions/scored/txn-old")
                        .with(authorities(AnalystAuthority.TRANSACTION_MONITOR_READ)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.engineIntelligence.status").value("ABSENT"));
    }

    @Test
    void engineIntelligenceEndpointUsesSameAuthorityAsScoredTransactionRead() throws Exception {
        when(engineIntelligenceReadService.read("txn-old"))
                .thenReturn(EngineIntelligenceReadModel.notProjected("txn-old"));

        mockMvc.perform(get("/api/v1/transactions/scored/txn-old/engine-intelligence")
                        .with(authorities(AnalystAuthority.TRANSACTION_MONITOR_READ)))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", containsString("no-store")))
                .andExpect(jsonPath("$.available").value(false))
                .andExpect(jsonPath("$.reason").value("NOT_PROJECTED"));

        verify(engineIntelligenceReadService).read("txn-old");
    }

    @Test
    void fraudCaseReadAloneCannotReadEngineIntelligence() throws Exception {
        mockMvc.perform(get("/api/v1/transactions/scored/txn-old/engine-intelligence")
                        .with(authorities(AnalystAuthority.FRAUD_CASE_READ)))
                .andExpect(status().isForbidden());

        verifyNoInteractions(engineIntelligenceReadService);
    }

    @Test
    void feedbackReadAuthorityCanReadFeedback() throws Exception {
        when(engineIntelligenceFeedbackReadService.read("txn-1", 25))
                .thenReturn(new EngineIntelligenceFeedbackReadModel(
                        "txn-1",
                        List.of(),
                        new EngineIntelligenceFeedbackPage(25, false)
                ));

        mockMvc.perform(get("/api/v1/transactions/scored/txn-1/engine-intelligence/feedback")
                        .with(authorities(AnalystAuthority.ENGINE_INTELLIGENCE_FEEDBACK_READ)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.transactionId").value("txn-1"));
    }

    @Test
    void transactionMonitorReadAloneCannotReadFeedback() throws Exception {
        mockMvc.perform(get("/api/v1/transactions/scored/txn-1/engine-intelligence/feedback")
                        .with(authorities(AnalystAuthority.TRANSACTION_MONITOR_READ)))
                .andExpect(status().isForbidden());

        verifyNoInteractions(engineIntelligenceFeedbackReadService);
    }

    @Test
    void feedbackWriteAloneCannotReadFeedback() throws Exception {
        mockMvc.perform(get("/api/v1/transactions/scored/txn-1/engine-intelligence/feedback")
                        .with(authorities(AnalystAuthority.ENGINE_INTELLIGENCE_FEEDBACK_WRITE)))
                .andExpect(status().isForbidden());

        verifyNoInteractions(engineIntelligenceFeedbackReadService);
    }

    @Test
    void fraudCaseReadAloneCannotReadFeedback() throws Exception {
        mockMvc.perform(get("/api/v1/transactions/scored/txn-1/engine-intelligence/feedback")
                        .with(authorities(AnalystAuthority.FRAUD_CASE_READ)))
                .andExpect(status().isForbidden());

        verifyNoInteractions(engineIntelligenceFeedbackReadService);
    }

    @Test
    void anonymousUserCannotReadFeedback() throws Exception {
        mockMvc.perform(get("/api/v1/transactions/scored/txn-1/engine-intelligence/feedback"))
                .andExpect(status().isUnauthorized());

        verifyNoInteractions(engineIntelligenceFeedbackReadService);
    }

    @Test
    void unknownFeedbackReadSiblingRouteIsDenied() throws Exception {
        mockMvc.perform(get("/api/v1/transactions/scored/txn-1/engine-intelligence/feedback/not-real")
                        .with(authorities(AnalystAuthority.ENGINE_INTELLIGENCE_FEEDBACK_READ)))
                .andExpect(status().isForbidden());

        verifyNoInteractions(engineIntelligenceFeedbackReadService);
    }

    @Test
    void anonymousCannotReadEngineIntelligence() throws Exception {
        mockMvc.perform(get("/api/v1/transactions/scored/txn-old/engine-intelligence"))
                .andExpect(status().isUnauthorized());

        verifyNoInteractions(engineIntelligenceReadService);
    }

    @Test
    void shouldAuthorizeFilteredScoredTransactionSearchBeforeValidationDetails() throws Exception {
        mockMvc.perform(get("/api/v1/transactions/scored")
                        .queryParam("query", "ab"))
                .andExpect(status().isUnauthorized());

        mockMvc.perform(get("/api/v1/transactions/scored")
                        .queryParam("query", "customer-123")
                        .with(authorities(AnalystAuthority.FRAUD_CASE_READ)))
                .andExpect(status().isForbidden());

        when(transactionMonitoringUseCase.listScoredTransactions(any(Pageable.class), any(ScoredTransactionSearchCriteria.class)))
                .thenReturn(new ScoredTransactionSearchResult(new PageImpl<>(List.of()), false));

        mockMvc.perform(get("/api/v1/transactions/scored")
                        .queryParam("query", "customer-123")
                        .with(authorities(AnalystAuthority.TRANSACTION_MONITOR_READ)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.content").isArray());
    }

    @Test
    void shouldAllowReadOnlyAnalystToReadGovernanceAuditHistoryOnly() throws Exception {
        when(governanceAdvisoryProjectionService.listAdvisories(any(), any()))
                .thenReturn(new GovernanceAdvisoryListResponse("AVAILABLE", 0, 200, List.of()));
        when(governanceAdvisoryProjectionService.analytics(7))
                .thenReturn(new GovernanceAdvisoryAnalyticsResponse(
                        "AVAILABLE",
                        null,
                        new GovernanceAdvisoryAnalyticsResponse.Window(
                                Instant.parse("2026-04-19T00:00:00Z"),
                                Instant.parse("2026-04-26T00:00:00Z"),
                                7
                        ),
                        new GovernanceAdvisoryAnalyticsResponse.Totals(0, 0, 0),
                        GovernanceAdvisoryAnalyticsResponse.emptyDecisionDistribution(),
                        GovernanceAdvisoryAnalyticsResponse.emptyLifecycleDistribution(),
                        new GovernanceAdvisoryAnalyticsResponse.ReviewTimeliness("LOW_CONFIDENCE", 0.0, 0.0)
                ));
        when(governanceAuditService.history("advisory-1"))
                .thenReturn(new com.frauddetection.alert.governance.audit.GovernanceAuditHistoryResponse(
                        "advisory-1",
                        "AVAILABLE",
                        List.of()
                ));

        mockMvc.perform(get("/governance/advisories").with(demoUser("READ_ONLY_ANALYST")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("AVAILABLE"));
        mockMvc.perform(get("/governance/advisories/analytics").with(demoUser("READ_ONLY_ANALYST")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("AVAILABLE"));
        mockMvc.perform(get("/governance/advisories/advisory-1/audit").with(demoUser("READ_ONLY_ANALYST")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.advisory_event_id").value("advisory-1"));

        mockMvc.perform(post("/governance/advisories/advisory-1/audit")
                        .with(demoUser("READ_ONLY_ANALYST"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"decision\":\"ACKNOWLEDGED\"}"))
                .andExpect(status().isForbidden());
    }

    @Test
    void shouldAllowReadOnlyAnalystToReadFraudCaseDetail() throws Exception {
        when(fraudCaseManagementService.getCase("case-1"))
                .thenReturn(fraudCaseDocument());

        mockMvc.perform(get("/api/v1/fraud-cases/case-1").with(demoUser("READ_ONLY_ANALYST")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.caseId").value("case-1"));
    }

    @Test
    void shouldReturn403WhenReadOnlyAnalystSubmitsDecision() throws Exception {
        mockMvc.perform(post("/api/v1/alerts/alert-1/decision")
                        .with(demoUser("READ_ONLY_ANALYST"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .header("X-Idempotency-Key", "idem-readonly-1")
                        .content(objectMapper.writeValueAsString(submitDecisionRequest())))
                .andExpect(status().isForbidden())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(jsonPath("$.status").value(403))
                .andExpect(jsonPath("$.error").value("Forbidden"))
                .andExpect(jsonPath("$.details[0]").value("reason:insufficient_authority"))
                .andExpect(jsonPath("$.message").value("Insufficient permissions."));
    }

    @Test
    void shouldAllowAnalystToSubmitDecision() throws Exception {
        when(alertManagementUseCase.submitDecision(eq("alert-1"), any(), any()))
                .thenReturn(new SubmitAnalystDecisionResponse(
                        "alert-1",
                        AnalystDecision.CONFIRMED_FRAUD,
                        AlertStatus.RESOLVED,
                        "event-1",
                        Instant.parse("2026-04-20T10:00:00Z")
                ));

        mockMvc.perform(post("/api/v1/alerts/alert-1/decision")
                        .with(demoUser("ANALYST"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .header("X-Idempotency-Key", "idem-analyst-1")
                        .content(objectMapper.writeValueAsString(submitDecisionRequest())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.resultingStatus").value("RESOLVED"));
    }

    @Test
    void shouldAllowAnalystToRecordGovernanceAudit() throws Exception {
        when(governanceAuditService.appendAudit(eq("advisory-1"), any()))
                .thenReturn(new GovernanceAuditEventResponse(
                        "audit-1",
                        "advisory-1",
                        GovernanceAuditDecision.ACKNOWLEDGED,
                        null,
                        "analyst-1",
                        "analyst-1",
                        List.of("ANALYST"),
                        Instant.parse("2026-04-26T00:00:00Z"),
                        "python-logistic-fraud-model",
                        "2026-04-21.trained.v1",
                        "HIGH",
                        "HIGH",
                        "SUFFICIENT_DATA"
                ));

        mockMvc.perform(post("/governance/advisories/advisory-1/audit")
                        .with(demoUser("ANALYST"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"decision\":\"ACKNOWLEDGED\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.actor_id").value("analyst-1"));
    }

    @Test
    void shouldAllowFraudOpsAdminToSubmitDecision() throws Exception {
        when(alertManagementUseCase.submitDecision(eq("alert-1"), any(), any()))
                .thenReturn(new SubmitAnalystDecisionResponse(
                        "alert-1",
                        AnalystDecision.CONFIRMED_FRAUD,
                        AlertStatus.RESOLVED,
                        "event-1",
                        Instant.parse("2026-04-20T10:00:00Z")
                ));

        mockMvc.perform(post("/api/v1/alerts/alert-1/decision")
                        .with(demoUser("FRAUD_OPS_ADMIN"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .header("X-Idempotency-Key", "idem-admin-1")
                        .content(objectMapper.writeValueAsString(submitDecisionRequest())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.resultingStatus").value("RESOLVED"));
    }

    @Test
    void shouldProtectPlatformAuditReadWithDedicatedAuthority() throws Exception {
        when(auditEventReadService.readEvents(any(), any(), any(), any(), any(), any(), any()))
                .thenReturn(new AuditEventReadResponse("AVAILABLE", null, null, 0, 50, List.of()));
        when(auditIntegrityService.verify(any(), any(), any(), any(), any()))
                .thenReturn(new AuditIntegrityResponse("VALID", 0, 100, "HEAD", false, false, false, null, null, null, null, null, null, List.of()));
        when(externalAuditIntegrityService.verify(any(), any()))
                .thenReturn(new ExternalAuditIntegrityResponse("VALID", 0, 100, "alert-service", "source_service:alert-service", null, null, null, null, List.of()));
        when(externalAuditIntegrityService.coverage(any(), any(), any()))
                .thenReturn(new ExternalAuditAnchorCoverageResponse("AVAILABLE", 0, 0, 0, null, List.of(), false, 100, null, null));
        when(auditEvidenceExportService.export(any(), any(), any(), any(), any(Boolean.class)))
                .thenReturn(new AuditEvidenceExportResponse(
                        "AVAILABLE",
                        0,
                        100,
                        "alert-service",
                        Instant.parse("2026-04-27T00:00:00Z"),
                        Instant.parse("2026-04-28T00:00:00Z"),
                        null,
                        null,
                        "AVAILABLE",
                        AuditEvidenceExportResponse.AnchorCoverage.empty(),
                        List.of()
                ));
        when(auditTrustAttestationService.attest(any(), any(), any()))
                .thenReturn(new AuditTrustAttestationResponse(
                        "AVAILABLE",
                        AuditTrustLevel.INTERNAL_ONLY,
                        "VALID",
                        "PARTIAL",
                        "DISABLED",
                        AuditTrustAttestationResponse.AnchorCoverage.empty(),
                        null,
                        null,
                        null,
                        "fingerprint",
                        null,
                        null,
                        "disabled",
                        "NONE",
                        "OPTIONAL",
                        "alert-service",
                        100,
                        List.of("not_legal_notarization")
                ));
        when(auditTrustAuthorityClient.keys())
                .thenReturn(List.of(new AuditTrustAuthorityKey(
                        "local-ed25519-key-1",
                        "Ed25519",
                        "public-key",
                        "96e6f95f0d3c51986336fb4eb7074b28ba1a765241b3853b779a0731b69a535b",
                        Instant.parse("2026-04-27T00:00:00Z"),
                        null,
                        "ACTIVE"
                )));
        when(auditDegradationService.unresolvedEvents()).thenReturn(List.of());
        when(auditDegradationService.resolveDegradation(eq("audit-1"), any(), any(), any()))
                .thenReturn(auditDegradationDocument());
        when(regulatedMutationRecoveryService.recoverNow())
                .thenReturn(new RegulatedMutationRecoveryRunResponse(1, 0, 0, 0, 1));
        when(regulatedMutationRecoveryService.backlog())
                .thenReturn(new RegulatedMutationRecoveryBacklogResponse(0, 0, null, 0, 0, Map.of(), Map.of()));
        when(regulatedMutationRecoveryService.inspectByCommandId("mutation-1"))
                .thenReturn(currentInspection(
                        "96e6f95f0d3c51986336fb4eb7074b28ba1a765241b3853b779a0731b69a535b",
                        "...em-1",
                        "SUBMIT_ANALYST_DECISION",
                        "ALERT",
                        "alert-1",
                        "FINALIZED_EVIDENCE_PENDING_EXTERNAL",
                        "COMPLETED",
                        null,
                        null,
                        true,
                        "audit-attempted",
                        "audit-success",
                        null,
                        null,
                        null,
                        Instant.parse("2026-05-01T00:00:00Z")
                ));
        when(regulatedMutationRecoveryService.inspectByIdempotencyHash("96e6f95f0d3c51986336fb4eb7074b28ba1a765241b3853b779a0731b69a535b"))
                .thenReturn(currentInspection(
                        "96e6f95f0d3c51986336fb4eb7074b28ba1a765241b3853b779a0731b69a535b",
                        "...em-1",
                        "SUBMIT_ANALYST_DECISION",
                        "ALERT",
                        "alert-1",
                        "FINALIZED_EVIDENCE_PENDING_EXTERNAL",
                        "COMPLETED",
                        null,
                        null,
                        true,
                        "audit-attempted",
                        "audit-success",
                        null,
                        null,
                        null,
                        Instant.parse("2026-05-01T00:00:00Z")
                ));
        when(externalAuditAnchorSink.capabilities()).thenReturn(providerCapabilities());
        when(outboxRecoveryService.backlog()).thenReturn(new OutboxBacklogResponse(1, 0, 0, 0, 0, 0, 0, 0, 0, 5L));
        when(outboxRecoveryService.recoverNow()).thenReturn(new OutboxRecoveryRunResponse(1, 0, 0, 1));
        when(outboxRecoveryService.resolveConfirmation(eq("event-1"), any(), any(), any()))
                .thenReturn(OutboxRecordResponse.from(outboxRecord("event-1", TransactionalOutboxStatus.PUBLISHED))
                        .withOperationStatus("FINALIZED_EVIDENCE_PENDING_EXTERNAL"));

        mockMvc.perform(get("/api/v1/audit/events").with(demoUser("FRAUD_OPS_ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("AVAILABLE"));
        mockMvc.perform(get("/api/v1/audit/integrity").with(demoUser("FRAUD_OPS_ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("VALID"));
        mockMvc.perform(get("/api/v1/audit/integrity/external").with(demoUser("FRAUD_OPS_ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("VALID"));
        mockMvc.perform(get("/api/v1/audit/integrity/external/coverage").with(demoUser("FRAUD_OPS_ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("AVAILABLE"));
        mockMvc.perform(get("/api/v1/audit/evidence/export")
                        .param("from", "2026-04-27T00:00:00Z")
                        .param("to", "2026-04-28T00:00:00Z")
                        .param("source_service", "alert-service")
                        .with(demoUser("FRAUD_OPS_ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("AVAILABLE"));
        mockMvc.perform(get("/api/v1/audit/trust/attestation").with(demoUser("FRAUD_OPS_ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.trust_level").value("INTERNAL_ONLY"));
        mockMvc.perform(get("/api/v1/audit/trust/keys").with(demoUser("FRAUD_OPS_ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].key_id").value("local-ed25519-key-1"));
        mockMvc.perform(get("/api/v1/audit/degradations").with(demoUser("FRAUD_OPS_ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.events").isArray());
        mockMvc.perform(post("/api/v1/audit/degradations/audit-1/resolve")
                        .with(demoUser("FRAUD_OPS_ADMIN"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"reason":"verified","evidence_reference":{"type":"TICKET","reference":"ticket-123","verified_at":"2026-04-30T12:00:00Z","verified_by":"ops-admin"}}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.audit_id").value("audit-1"));
        mockMvc.perform(post("/api/v1/audit/degradations/audit-1/resolve")
                        .with(authorities(AnalystAuthority.AUDIT_VERIFY))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"reason\":\"verified\"}"))
                .andExpect(status().isForbidden());
        mockMvc.perform(post("/api/v1/audit/degradations/audit-1/resolve")
                        .with(authorities(AnalystAuthority.AUDIT_DEGRADATION_RESOLVE))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"reason\":\"verified\"}"))
                .andExpect(status().isOk());
        mockMvc.perform(post("/api/v1/regulated-mutations/recover").with(demoUser("FRAUD_OPS_ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.recovered").value(1));
        mockMvc.perform(get("/api/v1/regulated-mutations/recovery/backlog").with(demoUser("FRAUD_OPS_ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total_recovery_required").value(0));
        mockMvc.perform(get("/api/v1/regulated-mutations/recovery/backlog").with(authorities(AnalystAuthority.AUDIT_VERIFY)))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/outbox/recovery/backlog").with(demoUser("FRAUD_OPS_ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.pending_count").value(1));
        mockMvc.perform(post("/api/v1/outbox/recovery/run").with(demoUser("FRAUD_OPS_ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.publish_attempted").value(1));
        mockMvc.perform(post("/api/v1/outbox/event-1/resolve-confirmation")
                        .with(demoUser("FRAUD_OPS_ADMIN"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .header("X-Idempotency-Key", "outbox-confirm-event-1")
                        .content("{\"resolution\":\"PUBLISHED\",\"reason\":\"broker offset verified\",\"evidence_reference\":{\"type\":\"BROKER_OFFSET\",\"reference\":\"topic=fraud-decisions,partition=0,offset=42\",\"verified_at\":\"2026-05-02T10:00:00Z\",\"verified_by\":\"ops-admin\"}}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.event_id").value("event-1"))
                .andExpect(jsonPath("$.payload").doesNotExist());
        mockMvc.perform(post("/api/v1/outbox/event-1/resolve-confirmation")
                        .with(demoUser("FRAUD_OPS_ADMIN"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"resolution\":\"PUBLISHED\",\"reason\":\"broker offset verified\",\"evidence_reference\":{\"type\":\"BROKER_OFFSET\",\"reference\":\"topic=fraud-decisions,partition=0,offset=42\",\"verified_at\":\"2026-05-02T10:00:00Z\",\"verified_by\":\"ops-admin\"}}"))
                .andExpect(status().isBadRequest());
        mockMvc.perform(get("/api/v1/outbox/recovery/backlog").with(authorities(AnalystAuthority.AUDIT_VERIFY)))
                .andExpect(status().isForbidden());
        mockMvc.perform(post("/api/v1/outbox/recovery/run").with(authorities(AnalystAuthority.OUTBOX_INSPECT)))
                .andExpect(status().isForbidden());
        mockMvc.perform(post("/api/v1/outbox/event-1/resolve-confirmation")
                        .with(authorities(AnalystAuthority.OUTBOX_INSPECT))
                        .contentType(MediaType.APPLICATION_JSON)
                        .header("X-Idempotency-Key", "outbox-confirm-event-1-denied")
                        .content("{\"resolution\":\"PUBLISHED\",\"reason\":\"broker offset verified\",\"evidence_reference\":{\"type\":\"BROKER_OFFSET\",\"reference\":\"topic=fraud-decisions,partition=0,offset=42\",\"verified_at\":\"2026-05-02T10:00:00Z\",\"verified_by\":\"ops-admin\"}}"))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/v1/outbox/fraud-alerts/recovery/backlog")
                        .with(authorities(AnalystAuthority.AUDIT_VERIFY)))
                .andExpect(status().isForbidden());
        mockMvc.perform(post("/api/v1/outbox/fraud-alerts/event-1/resolve-confirmation")
                        .with(authorities(AnalystAuthority.OUTBOX_INSPECT))
                        .contentType(MediaType.APPLICATION_JSON)
                        .header("X-Idempotency-Key", "fraud-alert-confirm-event-1-denied")
                        .content("{\"resolution\":\"PUBLISHED\",\"reason\":\"broker offset verified\",\"evidence_reference\":{\"type\":\"BROKER_OFFSET\",\"reference\":\"topic=fraud.alerts,partition=0,offset=42\",\"verified_at\":\"2026-05-02T10:00:00Z\",\"verified_by\":\"ops-admin\"}}"))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/v1/trust/incidents").with(demoUser("FRAUD_OPS_ADMIN")))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/trust/incidents/signals/preview").with(demoUser("FRAUD_OPS_ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.preview").value(true));
        mockMvc.perform(post("/api/v1/trust/incidents/incident-1/ack")
                        .with(demoUser("FRAUD_OPS_ADMIN"))
                        .header("X-Idempotency-Key", "trust-ack-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.incident_id").value("incident-1"));
        mockMvc.perform(post("/api/v1/trust/incidents/incident-1/resolve")
                        .with(demoUser("FRAUD_OPS_ADMIN"))
                        .header("X-Idempotency-Key", "trust-resolve-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"reason\":\"verified\",\"false_positive\":false,\"resolution_evidence\":{\"type\":\"RUNBOOK_STEP\",\"reference\":\"runbook-1\",\"verified_at\":\"2026-05-02T10:00:00Z\",\"verified_by\":\"ops-admin\"}}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.incident_id").value("incident-1"));
        mockMvc.perform(get("/api/v1/trust/incidents").with(authorities(AnalystAuthority.AUDIT_VERIFY)))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/v1/trust/incidents/signals/preview").with(authorities(AnalystAuthority.AUDIT_VERIFY)))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/v1/regulated-mutations/by-command/mutation-1").with(authorities(AnalystAuthority.AUDIT_VERIFY)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.idempotency_key").doesNotExist())
                .andExpect(jsonPath("$.lease_owner").doesNotExist())
                .andExpect(jsonPath("$.resource_id").doesNotExist())
                .andExpect(jsonPath("$.resource_id_present").value(true))
                .andExpect(jsonPath("$.resource_id_hash").exists())
                .andExpect(jsonPath("$.idempotency_key_hash").value("96e6f95f0d3c51986336fb4eb7074b28ba1a765241b3853b779a0731b69a535b"));
        mockMvc.perform(get("/api/v1/regulated-mutations/by-idempotency-hash/96e6f95f0d3c51986336fb4eb7074b28ba1a765241b3853b779a0731b69a535b").with(authorities(AnalystAuthority.AUDIT_VERIFY)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.idempotency_key").doesNotExist())
                .andExpect(jsonPath("$.lease_owner").doesNotExist())
                .andExpect(jsonPath("$.resource_id").doesNotExist())
                .andExpect(jsonPath("$.resource_id_present").value(true))
                .andExpect(jsonPath("$.resource_id_hash").exists())
                .andExpect(jsonPath("$.idempotency_key_hash").value("96e6f95f0d3c51986336fb4eb7074b28ba1a765241b3853b779a0731b69a535b"));
        verify(sensitiveReadAuditService, atLeastOnce()).audit(
                eq(ReadAccessEndpointCategory.REGULATED_MUTATION_INSPECTION),
                any(),
                any(),
                any(),
                any()
        );
        mockMvc.perform(post("/api/v1/regulated-mutations/recover").with(authorities(AnalystAuthority.AUDIT_VERIFY)))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/system/trust-level").with(demoUser("FRAUD_OPS_ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.witness_status").value("PROVIDER_CAPABILITY_VERIFIED"));

        mockMvc.perform(get("/api/v1/audit/events").with(demoUser("ANALYST")))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/v1/audit/integrity").with(demoUser("ANALYST")))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/v1/audit/integrity/external").with(demoUser("ANALYST")))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/v1/audit/integrity/external/coverage").with(demoUser("ANALYST")))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/v1/audit/evidence/export")
                        .param("from", "2026-04-27T00:00:00Z")
                        .param("to", "2026-04-28T00:00:00Z")
                        .param("source_service", "alert-service")
                        .with(demoUser("ANALYST")))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/v1/audit/trust/attestation").with(demoUser("ANALYST")))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/v1/audit/trust/keys").with(demoUser("ANALYST")))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/v1/audit/degradations").with(demoUser("ANALYST")))
                .andExpect(status().isForbidden());
        mockMvc.perform(post("/api/v1/regulated-mutations/recover").with(demoUser("ANALYST")))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/v1/regulated-mutations/recovery/backlog").with(demoUser("ANALYST")))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/v1/outbox/recovery/backlog").with(demoUser("ANALYST")))
                .andExpect(status().isForbidden());
        mockMvc.perform(post("/api/v1/outbox/recovery/run").with(demoUser("ANALYST")))
                .andExpect(status().isForbidden());
        mockMvc.perform(post("/api/v1/outbox/event-1/resolve-confirmation")
                        .with(demoUser("ANALYST"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"resolution\":\"PUBLISHED\",\"evidence_reference\":{\"type\":\"BROKER_OFFSET\",\"reference\":\"topic=fraud-decisions,partition=0,offset=42\",\"verified_at\":\"2026-05-02T10:00:00Z\",\"verified_by\":\"ops-admin\"}}"))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/v1/trust/incidents").with(demoUser("ANALYST")))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/v1/trust/incidents/signals/preview").with(demoUser("ANALYST")))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/v1/regulated-mutations/by-command/mutation-1").with(demoUser("ANALYST")))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/v1/regulated-mutations/by-idempotency-hash/96e6f95f0d3c51986336fb4eb7074b28ba1a765241b3853b779a0731b69a535b").with(demoUser("ANALYST")))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/system/trust-level").with(demoUser("ANALYST")))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/v1/audit/events").with(demoUser("REVIEWER")))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/v1/audit/events").with(demoUser("READ_ONLY_ANALYST")))
                .andExpect(status().isForbidden());
    }

    @Test
    void shouldRateLimitRegulatedMutationInspection() throws Exception {
        when(regulatedMutationInspectionRateLimiter.allow(any())).thenReturn(false);

        mockMvc.perform(get("/api/v1/regulated-mutations/by-command/mutation-1")
                        .with(authorities(AnalystAuthority.AUDIT_VERIFY)))
                .andExpect(status().isTooManyRequests());
    }

    @Test
    void shouldFailClosedWhenRegulatedMutationInspectionAuditFails() throws Exception {
        when(regulatedMutationRecoveryService.inspectByCommandId("mutation-1"))
                .thenReturn(currentInspection(
                        "96e6f95f0d3c51986336fb4eb7074b28ba1a765241b3853b779a0731b69a535b",
                        "...em-1",
                        "SUBMIT_ANALYST_DECISION",
                        "ALERT",
                        "alert-1",
                        "FINALIZED_EVIDENCE_PENDING_EXTERNAL",
                        "COMPLETED",
                        null,
                        null,
                        true,
                        "audit-attempted",
                        "audit-success",
                        null,
                        null,
                        null,
                        Instant.parse("2026-05-01T00:00:00Z")
                ));
        doThrow(new org.springframework.web.server.ResponseStatusException(
                org.springframework.http.HttpStatus.SERVICE_UNAVAILABLE,
                "Sensitive read audit unavailable."
        )).when(sensitiveReadAuditService).audit(
                eq(ReadAccessEndpointCategory.REGULATED_MUTATION_INSPECTION),
                any(),
                any(),
                any(),
                any()
        );

        mockMvc.perform(get("/api/v1/regulated-mutations/by-command/mutation-1")
                        .with(authorities(AnalystAuthority.AUDIT_VERIFY)))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.message").value("Sensitive read audit unavailable."));
    }

    @Test
    void shouldRequireDedicatedOperationalAuthoritiesInsteadOfAuditRead() throws Exception {
        when(externalAuditIntegrityService.verify(any(), any()))
                .thenReturn(new ExternalAuditIntegrityResponse("VALID", 0, 100, "alert-service", "source_service:alert-service", null, null, null, null, List.of()));
        when(externalAuditIntegrityService.coverage(any(), any(), any()))
                .thenReturn(new ExternalAuditAnchorCoverageResponse("AVAILABLE", 0, 0, 0, null, List.of(), false, 100, null, null));
        when(auditEvidenceExportService.export(any(), any(), any(), any(), any(Boolean.class)))
                .thenReturn(new AuditEvidenceExportResponse(
                        "AVAILABLE",
                        0,
                        100,
                        "alert-service",
                        Instant.parse("2026-04-27T00:00:00Z"),
                        Instant.parse("2026-04-28T00:00:00Z"),
                        null,
                        null,
                        "AVAILABLE",
                        AuditEvidenceExportResponse.AnchorCoverage.empty(),
                        List.of()
                ));
        when(auditTrustAttestationService.attest(any(), any(), any()))
                .thenReturn(new AuditTrustAttestationResponse(
                        "AVAILABLE",
                        AuditTrustLevel.INTERNAL_ONLY,
                        "VALID",
                        "PARTIAL",
                        "DISABLED",
                        AuditTrustAttestationResponse.AnchorCoverage.empty(),
                        null,
                        null,
                        null,
                        "fingerprint",
                        null,
                        null,
                        "disabled",
                        "NONE",
                        "OPTIONAL",
                        "alert-service",
                        100,
                        List.of("not_legal_notarization")
                ));
        when(auditTrustAuthorityClient.keys()).thenReturn(List.of());

        mockMvc.perform(get("/api/v1/audit/integrity/external").with(authorities(AnalystAuthority.AUDIT_READ)))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/v1/audit/integrity/external").with(authorities(AnalystAuthority.AUDIT_VERIFY)))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/audit/integrity/external/coverage").with(authorities(AnalystAuthority.AUDIT_READ)))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/v1/audit/integrity/external/coverage").with(authorities(AnalystAuthority.AUDIT_VERIFY)))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/audit/trust/attestation").with(authorities(AnalystAuthority.AUDIT_READ)))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/v1/audit/trust/attestation").with(authorities(AnalystAuthority.AUDIT_VERIFY)))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/audit/trust/keys").with(authorities(AnalystAuthority.AUDIT_READ)))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/v1/audit/trust/keys").with(authorities(AnalystAuthority.AUDIT_VERIFY)))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/audit/evidence/export")
                        .param("from", "2026-04-27T00:00:00Z")
                        .param("to", "2026-04-28T00:00:00Z")
                        .param("source_service", "alert-service")
                        .with(authorities(AnalystAuthority.AUDIT_READ)))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/v1/audit/evidence/export")
                        .param("from", "2026-04-27T00:00:00Z")
                        .param("to", "2026-04-28T00:00:00Z")
                        .param("source_service", "alert-service")
                        .with(authorities(AnalystAuthority.AUDIT_VERIFY)))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/v1/audit/evidence/export")
                        .param("from", "2026-04-27T00:00:00Z")
                        .param("to", "2026-04-28T00:00:00Z")
                        .param("source_service", "alert-service")
                        .with(authorities(AnalystAuthority.AUDIT_EXPORT)))
                .andExpect(status().isOk());
    }

    @Test
    void shouldReturn403WhenReadOnlyAnalystUpdatesFraudCase() throws Exception {
        mockMvc.perform(patch("/api/v1/fraud-cases/case-1")
                        .with(demoUser("READ_ONLY_ANALYST"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(updateFraudCaseRequest())))
                .andExpect(status().isForbidden())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(jsonPath("$.status").value(403))
                .andExpect(jsonPath("$.error").value("Forbidden"))
                .andExpect(jsonPath("$.details[0]").value("reason:insufficient_authority"))
                .andExpect(jsonPath("$.message").value("Insufficient permissions."));
    }

    @Test
    void shouldReturn403WhenAnalystUpdatesFraudCaseWithoutReviewerAuthority() throws Exception {
        mockMvc.perform(patch("/api/v1/fraud-cases/case-1")
                        .with(demoUser("ANALYST"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(updateFraudCaseRequest())))
                .andExpect(status().isForbidden())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(jsonPath("$.status").value(403))
                .andExpect(jsonPath("$.error").value("Forbidden"))
                .andExpect(jsonPath("$.details[0]").value("reason:insufficient_authority"))
                .andExpect(jsonPath("$.message").value("Insufficient permissions."));
    }

    @Test
    void shouldAllowReviewerToUpdateFraudCase() throws Exception {
        when(fraudCaseManagementService.updateCase(eq("case-1"), any(), eq("case-update-1")))
                .thenReturn(updateFraudCaseResponse());

        mockMvc.perform(patch("/api/v1/fraud-cases/case-1")
                        .with(demoUser("REVIEWER"))
                        .header("X-Idempotency-Key", "case-update-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(updateFraudCaseRequest())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.case_id").value("case-1"));
    }

    @Test
    void shouldAllowFraudOpsAdminToUpdateFraudCase() throws Exception {
        when(fraudCaseManagementService.updateCase(eq("case-1"), any(), eq("case-update-1")))
                .thenReturn(updateFraudCaseResponse());

        mockMvc.perform(patch("/api/v1/fraud-cases/case-1")
                        .with(demoUser("FRAUD_OPS_ADMIN"))
                        .header("X-Idempotency-Key", "case-update-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(updateFraudCaseRequest())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.case_id").value("case-1"));
    }

    private RequestPostProcessor demoUser(String roles) {
        return request -> {
            request.addHeader(DemoAuthHeaders.USER_ID, "analyst-1");
            request.addHeader(DemoAuthHeaders.ROLES, roles);
            return request;
        };
    }

    private RequestPostProcessor authorities(String... authorities) {
        AnalystPrincipal principal = new AnalystPrincipal("auditor-1", Set.of(AnalystRole.FRAUD_OPS_ADMIN), Set.of(authorities));
        UsernamePasswordAuthenticationToken token = new UsernamePasswordAuthenticationToken(
                principal,
                null,
                Set.of(authorities).stream().map(SimpleGrantedAuthority::new).toList()
        );
        return authentication(token);
    }

    private RequestPostProcessor policyActor(String... authorities) {
        AnalystPrincipal principal = new AnalystPrincipal("display-name", Set.of(), Set.of(authorities),
                "https://issuer.example/realm#stable-subject");
        UsernamePasswordAuthenticationToken token = new UsernamePasswordAuthenticationToken(principal, null,
                Set.of(authorities).stream().map(SimpleGrantedAuthority::new).toList());
        return authentication(token);
    }

    private SubmitAnalystDecisionRequest submitDecisionRequest() {
        return new SubmitAnalystDecisionRequest(
                "analyst-1",
                AnalystDecision.CONFIRMED_FRAUD,
                "Manual confirmation",
                List.of("kyc"),
                Map.of()
        );
    }

    private UpdateFraudCaseRequest updateFraudCaseRequest() {
        return new UpdateFraudCaseRequest(
                FraudCaseStatus.CONFIRMED_FRAUD,
                "analyst-1",
                "Confirmed rapid transfer abuse.",
                List.of("rapid-transfer")
        );
    }

    private FraudCaseDocument fraudCaseDocument() {
        FraudCaseDocument document = new FraudCaseDocument();
        document.setCaseId("case-1");
        document.setCustomerId("cust-1");
        document.setStatus(FraudCaseStatus.CONFIRMED_FRAUD);
        document.setTransactionIds(List.of());
        document.setTransactions(List.of());
        return document;
    }

    @Test
    void shouldRateLimitTrustIncidentSignalPreview() throws Exception {
        when(trustIncidentPreviewRateLimiter.allow(any())).thenReturn(false);

        mockMvc.perform(get("/api/v1/trust/incidents/signals/preview")
                        .with(demoUser("FRAUD_OPS_ADMIN")))
                .andExpect(status().isTooManyRequests());
    }

    private UpdateFraudCaseResponse updateFraudCaseResponse() {
        FraudCaseDocument document = fraudCaseDocument();
        FraudCaseResponse updated = new FraudCaseResponse(
                document.getCaseId(),
                document.getCustomerId(),
                null,
                document.getStatus(),
                null,
                null,
                null,
                null,
                null,
                null,
                null,
                null,
                null,
                null,
                List.of(),
                null,
                List.of(),
                List.of()
        );
        return new UpdateFraudCaseResponse(
                SubmitDecisionOperationStatus.FINALIZED_EVIDENCE_PENDING_EXTERNAL,
                null,
                "idem-hash",
                "case-1",
                null,
                updated,
                null
        );
    }

    private TransactionalOutboxRecordDocument outboxRecord(String eventId, TransactionalOutboxStatus status) {
        TransactionalOutboxRecordDocument document = new TransactionalOutboxRecordDocument();
        document.setEventId(eventId);
        document.setDedupeKey(eventId);
        document.setMutationCommandId("mutation-1");
        document.setResourceType("ALERT");
        document.setResourceId("alert-1");
        document.setEventType("FRAUD_DECISION");
        document.setPayloadHash("payload-hash");
        document.setStatus(status);
        document.setAttempts(1);
        document.setUpdatedAt(Instant.parse("2026-05-02T10:00:00Z"));
        return document;
    }

    private AuditDegradationEventDocument auditDegradationDocument() {
        AuditDegradationEventDocument document = new AuditDegradationEventDocument();
        document.setAuditId("audit-1");
        document.setType(AuditDegradationEventDocument.TYPE_POST_COMMIT_DEGRADED);
        document.setResourceType("ALERT");
        document.setResourceId("alert-1");
        document.setOperation("SUBMIT_ANALYST_DECISION");
        document.setTimestamp(Instant.parse("2026-04-30T12:00:00Z"));
        document.setResolved(true);
        document.setResolvedBy("analyst-1");
        document.setResolvedAt(Instant.parse("2026-04-30T12:05:00Z"));
        return document;
    }

    private ExternalWitnessCapabilities providerCapabilities() {
        return new ExternalWitnessCapabilities(
                "OBJECT_STORE",
                "object-store",
                "SAME_BOUNDARY",
                ExternalImmutabilityLevel.ENFORCED,
                true,
                true,
                true,
                true,
                ExternalWitnessTimestampType.APP_OBSERVED,
                "WEAK",
                true,
                true,
                false,
                ExternalDurabilityGuarantee.WITNESS_RETENTION
        );
    }
}
