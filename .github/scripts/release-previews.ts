import { main, SECRET_NAME } from '#ci/release-slack.ts';
import { runFailedStep } from '#ci/run-failed-step.ts';
import type { MessagePreview } from '#ci/slack-previews.ts';
import { RUNNER_ENV, WEBHOOK } from '#ci/slack-testing.ts';

const workflow = 'npm-publish.yml';
const job = 'notify';
const release = {
  ...RUNNER_ENV,
  [SECRET_NAME]: WEBHOOK,
  GITHUB_EVENT_NAME: 'release',
  GITHUB_REF_NAME: '1.2.3',
  CANDIDATE_RESULT: 'success',
  APPROVAL_RESULT: 'success',
  PUBLISH_RESULT: 'success',
  RELEASE_TAG: '1.2.3',
  RELEASE_NAME: 'Example release',
  RELEASE_URL: `https://github.com/${RUNNER_ENV.GITHUB_REPOSITORY}/releases/tag/1.2.3`,
  RELEASE_PRERELEASE: 'false',
};
const planted = '<!channel> @here <https://evil.invalid|ping> *bold*';

export const RELEASE_PREVIEWS: MessagePreview[] = [
  {
    name: 'release',
    workflow,
    job,
    cases: [
      {
        name: 'stable',
        when: 'The package is available on npm.',
        env: release,
        run: main,
      },
      {
        name: 'candidate-failed',
        when: 'The candidate failed its checks.',
        env: {
          ...release,
          CANDIDATE_RESULT: 'failure',
          APPROVAL_RESULT: 'skipped',
          PUBLISH_RESULT: 'skipped',
        },
        run: main,
      },
      {
        name: 'approval-failed',
        when: 'The release was not approved.',
        env: { ...release, APPROVAL_RESULT: 'failure', PUBLISH_RESULT: 'skipped' },
        run: main,
      },
      {
        name: 'publish-failed',
        when: 'Publishing or verifying the download failed.',
        env: { ...release, PUBLISH_RESULT: 'failure' },
        run: main,
      },
      {
        name: 'cancelled',
        when: 'GitHub cancelled the release.',
        env: {
          ...release,
          CANDIDATE_RESULT: 'cancelled',
          APPROVAL_RESULT: 'skipped',
          PUBLISH_RESULT: 'skipped',
        },
        run: main,
      },
      {
        name: 'worst-case',
        when: 'The release name is long and contains Slack markup.',
        env: { ...release, RELEASE_NAME: planted + '&'.repeat(4000) },
        run: main,
      },
      {
        name: 'fallback',
        when: 'The notification script did not run.',
        env: { ...release, PUBLISH_RESULT: 'failure' },
        run: runFailedStep(workflow, job),
      },
    ],
  },
];
