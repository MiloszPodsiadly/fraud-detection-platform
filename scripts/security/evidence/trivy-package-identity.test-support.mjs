// Identity fields from the retained Trivy 0.76.2 image reports for run 46259018817.
export const osPackageResults = [
  {
    Target: 'debian', Class: 'os-pkgs', Type: 'debian',
    Packages: [{
      Name: 'bsdutils', Version: '2.41.5', Release: '0+deb13u1', Epoch: 1, Arch: 'amd64',
      Identifier: { PURL: 'pkg:deb/debian/bsdutils@2.41.5-0%2Bdeb13u1?arch=amd64&distro=debian-13.8&epoch=1' },
    }],
  },
  {
    Target: 'ubuntu', Class: 'os-pkgs', Type: 'ubuntu',
    Packages: [{
      Name: 'bsdutils', Version: '2.39.3', Release: '9ubuntu6.6', Epoch: 1, Arch: 'amd64',
      Identifier: { PURL: 'pkg:deb/ubuntu/bsdutils@2.39.3-9ubuntu6.6?arch=amd64&distro=ubuntu-24.04&epoch=1' },
    }],
  },
  {
    Target: 'redhat', Class: 'os-pkgs', Type: 'redhat',
    Packages: [{
      Name: 'basesystem', Version: '11', Release: '13.el9', Arch: 'noarch',
      Identifier: { PURL: 'pkg:rpm/redhat/basesystem@11-13.el9?arch=noarch&distro=redhat-9.9' },
    }, {
      Name: 'gpg-pubkey', Version: '5a6340b3', Release: '6229229e', Arch: 'None',
      Identifier: { PURL: 'pkg:rpm/redhat/gpg-pubkey@5a6340b3-6229229e?arch=None&distro=redhat-9.9' },
    }],
  },
  {
    Target: 'alpine', Class: 'os-pkgs', Type: 'alpine',
    Packages: [{
      Name: 'alpine-baselayout', Version: '3.7.2-r1', Arch: 'x86_64',
      Identifier: { PURL: 'pkg:apk/alpine/alpine-baselayout@3.7.2-r1?arch=x86_64&distro=3.24.4' },
    }],
  },
];
