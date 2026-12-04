package com.frauddetection.alert.security.redis;

import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class RedisDirectoryOwnerTest {

    @Test
    void capturesAndVerifiesNumericUnixOwnershipWithoutDocker() throws IOException {
        Path directory = Files.createTempDirectory("redis-directory-owner-");
        try {
            Assumptions.assumeTrue(Files.getFileStore(directory).supportsFileAttributeView("unix"),
                    "Unix ownership capture requires a filesystem with the Unix attribute view");

            int expectedUid = ((Number) Files.getAttribute(directory, "unix:uid", LinkOption.NOFOLLOW_LINKS)).intValue();
            int expectedGid = ((Number) Files.getAttribute(directory, "unix:gid", LinkOption.NOFOLLOW_LINKS)).intValue();
            int expectedMode = ((Number) Files.getAttribute(directory, "unix:mode", LinkOption.NOFOLLOW_LINKS)).intValue() & 0777;

            RedisAclIntegrationTest.DirectoryOwner owner = RedisAclIntegrationTest.directoryOwner(directory);

            assertThat(owner)
                    .isNotNull()
                    .isEqualTo(new RedisAclIntegrationTest.DirectoryOwner(expectedUid, expectedGid, expectedMode));
            assertThatCode(() -> RedisAclIntegrationTest.verifyHostDirectoryOwnership(directory, owner))
                    .doesNotThrowAnyException();

            String malformedSelector = "unix:uid," + "unix:gid";
            assertThatThrownBy(() -> Files.readAttributes(directory, malformedSelector, LinkOption.NOFOLLOW_LINKS))
                    .isInstanceOf(IllegalArgumentException.class);
            assertThat(RedisAclIntegrationTest.directoryOwner(directory))
                    .as("valid ownership capture must not reinterpret a malformed selector as unsupported Unix attributes")
                    .isNotNull();
        } finally {
            Files.deleteIfExists(directory);
        }
    }
}
