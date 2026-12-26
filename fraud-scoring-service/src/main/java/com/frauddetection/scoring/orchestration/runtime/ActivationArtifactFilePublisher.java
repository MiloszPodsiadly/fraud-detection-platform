package com.frauddetection.scoring.orchestration.runtime;

import tools.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.nio.channels.FileChannel;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.nio.file.attribute.PosixFilePermission;
import java.util.Set;

/** Publishes a fully serialized signed bundle under the same deterministic name the runtime provider reads. */
final class ActivationArtifactFilePublisher {
    private static final Set<PosixFilePermission> PRIVATE_FILE_PERMISSIONS = Set.of(
            PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE);
    private static final Set<PosixFilePermission> PRIVATE_DIRECTORY_PERMISSIONS = Set.of(
            PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE, PosixFilePermission.OWNER_EXECUTE);

    private ActivationArtifactFilePublisher() { }

    static Path publish(
            Path artifactsDirectory,
            SignedActivationArtifactFileProvider.SignedArtifactDocument document,
            ObjectMapper objectMapper
    ) throws IOException {
        if (artifactsDirectory == null || document == null || objectMapper == null) {
            throw new IllegalArgumentException("ACTIVATION_ARTIFACT_PUBLICATION_INPUT_INVALID");
        }
        Path directory = artifactsDirectory.toAbsolutePath().normalize();
        Files.createDirectories(directory);
        if (!Files.isDirectory(directory, LinkOption.NOFOLLOW_LINKS) || Files.isSymbolicLink(directory)) {
            throw new IOException("ACTIVATION_ARTIFACT_DIRECTORY_INVALID");
        }
        setPrivateDirectoryPermissions(directory);
        byte[] bytes = objectMapper.writeValueAsBytes(document);
        if (bytes.length < 1 || bytes.length > SignedActivationArtifactFileProvider.MAX_DOCUMENT_BYTES) {
            throw new IOException("ACTIVATION_ARTIFACT_DOCUMENT_SIZE_INVALID");
        }
        Path target = directory.resolve(SignedActivationArtifactFileProvider.artifactFileName(
                document.plan().occurrence(), document.plan().engineId()));
        Path pending = Files.createTempFile(directory, ".activation-", ".pending");
        try {
            setPrivatePermissions(pending);
            Files.write(pending, bytes, StandardOpenOption.TRUNCATE_EXISTING, StandardOpenOption.WRITE);
            try (FileChannel channel = FileChannel.open(pending, StandardOpenOption.WRITE)) {
                channel.force(true);
            }
            try {
                Files.createLink(target, pending);
            } catch (java.nio.file.FileAlreadyExistsException duplicate) {
                throw new IOException("ACTIVATION_ARTIFACT_ALREADY_PUBLISHED", duplicate);
            }
            return target;
        } finally {
            Files.deleteIfExists(pending);
        }
    }

    private static void setPrivatePermissions(Path file) throws IOException {
        try {
            Files.setPosixFilePermissions(file, PRIVATE_FILE_PERMISSIONS);
        } catch (UnsupportedOperationException unsupported) {
            // Windows ACLs are inherited from the private local artifact directory.
        }
    }

    private static void setPrivateDirectoryPermissions(Path directory) throws IOException {
        try {
            Files.setPosixFilePermissions(directory, PRIVATE_DIRECTORY_PERMISSIONS);
        } catch (UnsupportedOperationException unsupported) {
            // Windows ACLs are inherited from the private local activation directory.
        }
    }
}
