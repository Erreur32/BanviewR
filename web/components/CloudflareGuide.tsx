import { Fragment, type ReactNode, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { CodeBlock } from './CodeBlock.tsx';
import { Button, Modal } from './ui.tsx';

// Which token a connection needs: an IP list, or access rules on the account or on one zone
export type TokenKind = 'list' | 'account' | 'zone';
type StepId = 'before' | 'token' | 'connection' | 'rule' | 'start' | 'mistake';
export type GuideAt = { step: StepId; kind: TokenKind; listName: string };

// Cloudflare asks which account and domain to open: no id of the user's is needed here
const LINKS = {
  tokens: 'https://dash.cloudflare.com/profile/api-tokens',
  lists: 'https://dash.cloudflare.com/?to=/:account/configurations',
  home: 'https://dash.cloudflare.com/?to=/:account/home',
  rules: 'https://dash.cloudflare.com/?to=/:account/:zone/security/security-rules',
  events: 'https://dash.cloudflare.com/?to=/:account/:zone/security/analytics',
};
type Action = { id: string; link?: keyof typeof LINKS; extra?: ReactNode };

// What to tick for the token, as Cloudflare writes it: the same right goes by two names, depending on the account
const LEVELS = ['edit', 'write'] as const;
const PERMISSIONS: Record<TokenKind, Record<(typeof LEVELS)[number], string>> = {
  list: { edit: 'Account Filter Lists', write: 'Account Rule Lists' },
  account: { edit: 'Account Firewall Access Rules', write: 'Account Firewall Access Rules' },
  zone: { edit: 'Firewall Services', write: 'Firewall Services' },
};

// Access rules block by themselves: no custom rule to create, nor to turn off
const stepsOf = (kind: TokenKind): StepId[] =>
  kind === 'list'
    ? ['before', 'token', 'connection', 'rule', 'start', 'mistake']
    : ['before', 'token', 'connection', 'start', 'mistake'];

function actionsOf(step: StepId, kind: TokenKind, expression: ReactNode): Action[] {
  switch (step) {
    case 'before':
      return kind === 'list' ? [{ id: 'logs' }, { id: 'list', link: 'lists' }, { id: 'taken' }] : [{ id: 'logs' }];
    case 'token':
      return [
        { id: 'open', link: 'tokens' },
        { id: kind === 'zone' ? 'policyZone' : 'policyAccount' },
        { id: `permission.${kind}`, extra: <ToTick kind={kind} /> },
        { id: 'expiry' },
        { id: 'filter' },
        { id: 'copy' },
        { id: 'once' },
      ];
    case 'connection':
      return [
        { id: 'add' },
        kind === 'zone' ? { id: 'zone' } : { id: 'account', link: 'home' },
        { id: 'jail' },
        { id: 'test' },
      ];
    case 'rule':
      return [
        { id: 'open', link: 'rules' },
        { id: 'expression', extra: expression },
        { id: 'action' },
        { id: 'order' },
        { id: 'deploy' },
        { id: 'others' },
      ];
    case 'start':
      return [{ id: 'start' }, { id: 'check', link: 'events' }, { id: 'more' }];
    case 'mistake':
      return kind === 'list' ? [{ id: 'one' }, { id: 'all', link: 'rules' }] : [{ id: 'one' }];
  }
}

function ActionText({ path, link }: Readonly<{ path: string; link?: keyof typeof LINKS }>) {
  return (
    <Trans
      i18nKey={`cloudflare.guide.${path}`}
      components={{
        b: <strong className="font-semibold text-text" />,
        a: (
          // biome-ignore lint/a11y/useAnchorContent: Trans puts the text of the link in it
          <a
            href={link && LINKS[link]}
            target="_blank"
            rel="noreferrer"
            className="font-medium text-accent hover:underline"
          />
        ),
      }}
    />
  );
}

// The one box to tick, shown as in Cloudflare: lost in a sentence, its level was easy to miss.
// One line per name: a right that keeps the same name shows its two levels side by side
function ToTick({ kind }: Readonly<{ kind: TokenKind }>) {
  const { t } = useTranslation();
  const names = [...new Set(LEVELS.map((level) => PERMISSIONS[kind][level]))];
  return (
    <div className="space-y-2 rounded-md border border-accent/40 bg-accent/10 p-3">
      {names.map((name, i) => (
        <div key={name}>
          {i > 0 && <p className="mb-2 text-xs">{t('cloudflare.guide.tick.or')}</p>}
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span aria-hidden="true" className="text-accent">
              ☑
            </span>
            <strong className="font-semibold text-text">{name}</strong>
            <span>{t('cloudflare.guide.tick.level')}</span>
            {LEVELS.filter((level) => PERMISSIONS[kind][level] === name).map((level, n) => (
              <Fragment key={level}>
                {n > 0 && <span>{t('cloudflare.guide.tick.orLevel')}</span>}
                <strong className="whitespace-nowrap rounded bg-accent-strong px-2 py-0.5 font-semibold text-on-accent">
                  {t(`cloudflare.guide.tick.${level}`)}
                </strong>
              </Fragment>
            ))}
          </p>
        </div>
      ))}
      <p className="border-t border-border pt-2">
        <ActionText path="tick.same" />
      </p>
    </div>
  );
}

function Guide({ at, onClose }: Readonly<{ at: GuideAt; onClose: () => void }>) {
  const { t } = useTranslation();
  const [step, setStep] = useState(at.step);
  const steps = stepsOf(at.kind);
  const index = steps.indexOf(step);
  const previous = steps[index - 1];
  const next = steps[index + 1];
  const expression = <CodeBlock label={t('cloudflare.expression')} code={`ip.src in $${at.listName}`} />;
  return (
    <div className="grid gap-6 md:grid-cols-[14rem_1fr]">
      <nav aria-label={t('cloudflare.guide.title')} className="md:border-r md:border-border md:pr-4">
        <ol className="flex gap-1 overflow-x-auto md:flex-col">
          {steps.map((id, i) => (
            <li key={id}>
              <button
                type="button"
                aria-current={id === step ? 'step' : undefined}
                onClick={() => setStep(id)}
                className={`flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm ${id === step ? 'bg-accent/10 font-semibold text-text' : 'text-muted hover:bg-bg2 hover:text-text'}`}
              >
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${id === step ? 'bg-accent-strong text-on-accent' : 'border border-border bg-bg2'}`}
                >
                  {i + 1}
                </span>
                <span className="whitespace-nowrap md:whitespace-normal">{t(`cloudflare.guide.${id}.short`)}</span>
              </button>
            </li>
          ))}
        </ol>
      </nav>
      <div className="flex min-w-0 flex-col md:min-h-[27rem]">
        <h3 className="text-lg font-semibold">{t(`cloudflare.guide.${step}.title`)}</h3>
        <p className="mt-1 text-sm text-muted">{t(`cloudflare.guide.${step}.lead`)}</p>
        <ul className="mt-4 flex-1 divide-y divide-border border-t border-border">
          {actionsOf(step, at.kind, expression).map(({ id, link, extra }) => (
            <li key={id} className="space-y-3 py-3 text-sm leading-relaxed text-muted">
              <p>
                <ActionText path={`${step}.${id}`} link={link} />
              </p>
              {extra}
            </li>
          ))}
        </ul>
        <div className="mt-4 flex items-center justify-between gap-3 border-t border-border pt-4">
          <span className="text-xs text-muted">
            {t('cloudflare.guide.progress', { step: index + 1, total: steps.length })}
          </span>
          <div className="flex gap-2">
            {previous && (
              <Button variant="secondary" onClick={() => setStep(previous)}>
                {t('cloudflare.guide.previous')}
              </Button>
            )}
            <Button onClick={() => (next ? setStep(next) : onClose())}>
              {t(next ? 'cloudflare.guide.next' : 'common.close')}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

// From the token to the first blocked request, one step at a time, opened at the step asked for
export function CloudflareGuide({ at, onClose }: Readonly<{ at: GuideAt | null; onClose: () => void }>) {
  const { t } = useTranslation();
  return (
    <Modal open={at !== null} title={t('cloudflare.guide.title')} size="xl" onClose={onClose}>
      {at && <Guide at={at} onClose={onClose} />}
    </Modal>
  );
}
