export function evaluateRequiredKafkaConsumerJobResults(selectionManifest, requiredJobs) {
  const selectedArtifacts = Array.isArray(selectionManifest?.selectedArtifacts)
    ? selectionManifest.selectedArtifacts
    : [];
  const jobResults = {};
  const failures = [];

  for (const job of requiredJobs) {
    const executions = selectedArtifacts.filter((entry) => entry.producerJobId === job);
    if (executions.length === 0) {
      jobResults[job] = 'missing';
      failures.push(`Kafka consumer prerequisite ${job} has no trusted effective producer selection.`);
      continue;
    }
    const failed = executions.find((entry) => entry.producerStatus !== 'completed' || entry.producerConclusion !== 'success');
    jobResults[job] = failed ? String(failed.producerConclusion ?? failed.producerStatus ?? 'unknown') : 'success';
    if (failed) failures.push(`Kafka consumer prerequisite ${job} completed with ${jobResults[job]}.`);
  }

  return { jobResults, failures };
}
