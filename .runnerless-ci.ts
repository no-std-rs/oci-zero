import {
  badge, BadgeSize, BadgeSource, checks, Delivery, jobs, operation, OperationRef,
  packages, RegistryPublishRequest, release, repo, workflow, WriteResult,
} from "runnerless/v1";

const program = workflow()
  .titlePolicy()
  .use(badge("badge", BadgeSize.Medium, BadgeSource.SlowestJob))
  .use(release.please())
  .on("crate-publishing", ["workflow_run", "runnerless_completion"], publishCrates);

export function configure(): void { program.configure(); }
export function run(): void { program.run(); }

// Actions supplies verified upload assets; registry credentials and writes stay
// inside Runnerless. Each independently versioned crate retains its own tag.
function publicationResult(name: string): void {
  const job = jobs.find("publish-" + name);
  if (job.found) checks.report("crates.io / " + name, job.succeeded(), "crates.io publication: " + job.describe());
}

function stageCrate(d: Delivery, name: string, versionFile: string,
  first: OperationRef<WriteResult> | null = null,
  second: OperationRef<WriteResult> | null = null): OperationRef<WriteResult> | null {
  const version = repo.readText(versionFile, "head").trim();
  const tag = name + "-v" + version;
  if (d.workflowPath == ".github/workflows/publish-release.yml" && d.headRef != tag) return null;
  // This also fences CI recovery to the immutable release's exact source SHA.
  if (!packages.releasePublished(tag, version)) return null;
  const op = operation("publish-" + name);
  if (first !== null) op.after(first);
  if (second !== null) op.after(second);
  return packages.crates(op, new RegistryPublishRequest(tag, version)
    .add(name, name + "-" + version + ".cargo-upload"));
}

function publishCrates(d: Delivery): void {
  if (d.isCompletion()) {
    publicationResult("gzip-zero");
    publicationResult("zstd-zero");
    publicationResult("oci-zero");
    return;
  }
  if (d.isPullRequest()) return;
  const preparedRelease = d.workflowRunSucceeded(".github/workflows/publish-release.yml");
  // An existing release predating this workflow can prepare assets from current
  // main, then replay its existing successful CI at the exact release revision.
  // Ordinary current-main CI is not a release-asset completion signal.
  const recovery = d.workflowRunSucceeded(".github/workflows/ci.yml")
    && d.headRef == d.baseRef
    && d.head != d.base;
  if (!preparedRelease && !recovery) return;
  const gzip = stageCrate(d, "gzip-zero", "gzip-zero/version.txt");
  const zstd = stageCrate(d, "zstd-zero", "zstd-zero/version.txt");
  stageCrate(d, "oci-zero", "version.txt", gzip, zstd);
}
