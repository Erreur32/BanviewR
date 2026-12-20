// Checks that a file was built by release.yml on GitHub's machines, for a given tag and from the commit
// that tag has here: what `gh attestation verify` does, missing from Debian's gh. The signature, its
// certificate and its log entry are verified by sigstore, which comes with npm.
import { execFileSync } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { GH, GIT } from './signing.mjs';

const REPO = 'Erreur32/BanviewR';
const run = (command, args) =>
  execFileSync(command, args, { encoding: 'utf8', cwd: import.meta.dirname, maxBuffer: 32 * 1024 * 1024 }).trim();

export async function assertBuiltByRelease(content, tag) {
  const commit = run(GIT, ['rev-parse', `${tag}^{commit}`]);
  const { verify } = createRequire(
    join(run(join(dirname(process.execPath), 'npm'), ['root', '-g']), 'npm', 'package.json'),
  )('sigstore');
  const digest = createHash('sha256').update(content).digest('hex');
  const identity = `https://github.com/${REPO}/.github/workflows/release.yml@refs/tags/${tag}`;
  const { attestations } = JSON.parse(run(GH, ['api', `repos/${REPO}/attestations/sha256:${digest}`]));

  let reason = 'no attestation';
  for (const { bundle } of attestations) {
    try {
      await verify(bundle, {
        certificateIssuer: 'https://token.actions.githubusercontent.com',
        certificateIdentityURI: identity,
      });
      // Compared here too, in the certificate just verified: sigstore may read the identity as a pattern
      const { certificate, x509CertificateChain } = bundle.verificationMaterial;
      const { rawBytes } = certificate ?? x509CertificateChain.certificates[0];
      const builder = new X509Certificate(Buffer.from(rawBytes, 'base64')).subjectAltName;
      if (builder !== `URI:${identity}`) throw new Error(`built by ${builder}`);
      const { subject, predicate } = JSON.parse(Buffer.from(bundle.dsseEnvelope.payload, 'base64').toString('utf8'));
      if (!subject.some((item) => item.digest?.sha256 === digest)) throw new Error('attestation of another file');
      const { resolvedDependencies, internalParameters } = predicate.buildDefinition;
      const built = resolvedDependencies[0].digest.gitCommit;
      if (built !== commit) throw new Error(`built from ${built}, ${tag} is ${commit} here`);
      if (internalParameters.github.runner_environment !== 'github-hosted') throw new Error('not built on GitHub');
      return identity;
    } catch (err) {
      reason = err.message;
    }
  }
  throw new Error(`origin not verified (${reason})`);
}
