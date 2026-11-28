#!/usr/bin/env python3
"""Install the pinned actionlint release after verifying upstream checksums."""

from __future__ import annotations

import hashlib
import platform
import shutil
import tarfile
import urllib.request
import zipfile
from pathlib import Path


VERSION = "1.7.12"
CHECKSUMS_SHA256 = "433028cf0ba3c42163ea1a668dedce30fcdbe84fe912b1a5e288c006eab8a4f5"
BASE_URL = f"https://github.com/rhysd/actionlint/releases/download/v{VERSION}"
ROOT = Path(__file__).resolve().parents[2]
INSTALL_DIR = ROOT / "target" / "tools" / f"actionlint-{VERSION}"


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def download(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": "FDP-157-workflow-preflight"})
    with urllib.request.urlopen(request, timeout=30) as response:
        return response.read()


def main() -> int:
    system = platform.system().lower()
    machine = platform.machine().lower()
    if system == "windows" and machine in {"amd64", "x86_64"}:
        archive_name = f"actionlint_{VERSION}_windows_amd64.zip"
        executable_name = "actionlint.exe"
    elif system == "linux" and machine in {"x86_64", "amd64"}:
        archive_name = f"actionlint_{VERSION}_linux_amd64.tar.gz"
        executable_name = "actionlint"
    elif system == "linux" and machine in {"aarch64", "arm64"}:
        archive_name = f"actionlint_{VERSION}_linux_arm64.tar.gz"
        executable_name = "actionlint"
    else:
        raise SystemExit(f"Pinned actionlint bootstrap does not support {system}/{machine}.")

    checksums = download(f"{BASE_URL}/actionlint_{VERSION}_checksums.txt")
    if sha256(checksums) != CHECKSUMS_SHA256:
        raise SystemExit("Official actionlint checksum manifest did not match its pinned SHA-256.")
    expected = None
    for line in checksums.decode("ascii").splitlines():
        digest, separator, filename = line.partition("  ")
        if separator and filename == archive_name:
            expected = digest
            break
    if expected is None or len(expected) != 64:
        raise SystemExit(f"Official actionlint checksum manifest has no entry for {archive_name}.")

    archive = download(f"{BASE_URL}/{archive_name}")
    if sha256(archive) != expected:
        raise SystemExit(f"Pinned actionlint archive {archive_name} failed SHA-256 verification.")

    INSTALL_DIR.mkdir(parents=True, exist_ok=True)
    temporary = INSTALL_DIR / f"{archive_name}.download"
    temporary.write_bytes(archive)
    try:
        if archive_name.endswith(".zip"):
            with zipfile.ZipFile(temporary) as package:
                member = next((name for name in package.namelist() if Path(name).name == executable_name), None)
                if member is None:
                    raise SystemExit("Verified actionlint archive does not contain its executable.")
                (INSTALL_DIR / executable_name).write_bytes(package.read(member))
        else:
            with tarfile.open(temporary, "r:gz") as package:
                member = next((item for item in package.getmembers()
                               if Path(item.name).name == executable_name and item.isfile()), None)
                if member is None:
                    raise SystemExit("Verified actionlint archive does not contain its executable.")
                source = package.extractfile(member)
                if source is None:
                    raise SystemExit("Unable to extract the verified actionlint executable.")
                with source, (INSTALL_DIR / executable_name).open("wb") as output:
                    shutil.copyfileobj(source, output)
    finally:
        temporary.unlink(missing_ok=True)

    executable = INSTALL_DIR / executable_name
    if system != "windows":
        executable.chmod(0o755)
    print(executable.as_posix())
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
