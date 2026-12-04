#!/usr/bin/env bash
set -euo pipefail

workspace="$(git rev-parse --show-toplevel)"
cd "$workspace"
mkdir -p target/sbom
maven_repository="${MAVEN_LOCAL_REPOSITORY:-$workspace/target/security/home/.m2/repository}"
mkdir -p "$(dirname "$maven_repository")"
maven_dependency_plugin="$(node scripts/security/run-security-gate.mjs policy --get tools.mavenDependencyPlugin)"
cyclonedx_maven_plugin="$(node scripts/security/run-security-gate.mjs policy --get tools.cyclonedxMavenPlugin)"

mvn -B -C -DskipTests "-Dmaven.repo.local=$maven_repository" install

reactor_pom_list="$(mktemp)"
tree_tmp=""
plugin_tmp=""
aggregate_name="maven-resolved-${BASHPID:-$$}"
aggregate_output="$workspace/target/sbom/$aggregate_name.json"
aggregate_output_owned=0
cleanup() {
  rm -f -- "$reactor_pom_list"
  [[ -z "$tree_tmp" ]] || rm -f -- "$tree_tmp"
  [[ -z "$plugin_tmp" ]] || rm -f -- "$plugin_tmp"
  if [[ "$aggregate_output_owned" -eq 1 ]]; then
    rm -f -- "$aggregate_output"
  fi
}
trap cleanup EXIT
if ! node scripts/security/run-security-gate.mjs maven-reactor-list > "$reactor_pom_list"; then
  echo "Failed to enumerate Maven reactor POMs for SBOM generation." >&2
  exit 1
fi
mapfile -d '' -t reactor_poms < "$reactor_pom_list"
if [[ "${#reactor_poms[@]}" -eq 0 ]]; then
  echo "Maven reactor discovery returned no POMs; refusing to generate an incomplete SBOM." >&2
  exit 1
fi

processed_reactor_poms=0
for pom in "${reactor_poms[@]}"; do
  if [[ ! -f "$pom" ]]; then
    echo "Maven reactor POM disappeared before inventory generation: $pom" >&2
    exit 1
  fi
  module_dir="$(dirname "$pom")"
  mkdir -p "$module_dir/target"
  tree_output="$workspace/${module_dir#./}/target/maven-dependency-tree.json"
  plugin_output="$workspace/${module_dir#./}/target/maven-plugin-dependencies.txt"
  tree_tmp="$(mktemp "$tree_output.XXXXXX")"
  plugin_tmp="$(mktemp "$plugin_output.XXXXXX")"

  mvn -B -C -N -DskipTests "-Dmaven.repo.local=$maven_repository" -f "$pom" \
    "org.apache.maven.plugins:maven-dependency-plugin:${maven_dependency_plugin}:tree" \
    -DoutputType=json \
    "-DoutputFile=$tree_tmp"
  if [[ ! -s "$tree_tmp" ]]; then
    echo "Resolved Maven dependency tree is missing or empty for $pom." >&2
    exit 1
  fi
  mv "$tree_tmp" "$tree_output"
  tree_tmp=""

  mvn -B -C -N -DskipTests "-Dmaven.repo.local=$maven_repository" -f "$pom" \
    "org.apache.maven.plugins:maven-dependency-plugin:${maven_dependency_plugin}:resolve-plugins" \
    "-DoutputFile=$plugin_tmp"
  if [[ ! -s "$plugin_tmp" ]]; then
    echo "Resolved Maven build-plugin inventory is missing or empty for $pom." >&2
    exit 1
  fi
  mv "$plugin_tmp" "$plugin_output"
  plugin_tmp=""
  processed_reactor_poms=$((processed_reactor_poms + 1))
done
if [[ "$processed_reactor_poms" -ne "${#reactor_poms[@]}" ]]; then
  echo "Maven dependency and plugin inventories do not cover every discovered reactor POM." >&2
  exit 1
fi
if [[ -e "$aggregate_output" ]]; then
  echo "A temporary Maven CycloneDX output path already exists; refusing to count it as fresh evidence." >&2
  exit 1
fi
aggregate_output_owned=1

mvn -B -C -DskipTests "-Dmaven.repo.local=$maven_repository" \
  -Dproject.build.outputTimestamp=0 \
  "org.cyclonedx:cyclonedx-maven-plugin:${cyclonedx_maven_plugin}:makeAggregateBom" \
  -DschemaVersion=1.6 \
  -DoutputFormat=json \
  "-DoutputName=$aggregate_name" \
  -DoutputDirectory=target/sbom \
  -DincludeBomSerialNumber=false \
  -DincludeTestScope=true \
  -DoutputReactorProjects=false

if [[ ! -s "$aggregate_output" ]]; then
  echo "Aggregate Maven CycloneDX SBOM is missing or empty." >&2
  exit 1
fi
mv "$aggregate_output" target/sbom/maven-resolved.cdx.json
aggregate_output_owned=0
