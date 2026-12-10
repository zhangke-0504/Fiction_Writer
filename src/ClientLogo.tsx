import type { CSSProperties } from 'react';
import { modelClients, type ClientFamilyId } from '../shared/model-clients';

const logos = import.meta.glob<string>('./assets/model-clients/*.{svg,png}', {
  query: '?no-inline',
  import: 'default',
  eager: true,
});

const monochrome = new Set(['openai', 'grok', 'githubcopilot', 'codebuddy', 'qoder']);

function asset(name: string) {
  return logos[`./assets/model-clients/${name}.svg`] ?? logos[`./assets/model-clients/${name}.png`];
}

export function ClientLogo({ id, name }: { id?: ClientFamilyId; name: string }) {
  const client = modelClients.find((client) => client.id === id);
  const logo = client && asset(client.logo);
  const badge = client && 'badge' in client ? client.badge : undefined;
  const mask = client && monochrome.has(client.logo) && logo;
  return (
    <span className="model-client-logo" aria-hidden="true">
      {!logo ? (
        Array.from(name)[0]?.toUpperCase()
      ) : mask ? (
        <span
          className="model-client-mask"
          style={{ '--client-mask': `url("${mask}")` } as CSSProperties}
        />
      ) : (
        <>
          <img src={logo} className={id === 'kimi' ? 'model-client-kimi-light' : undefined} alt="" />
          {id === 'kimi' && <img src={asset('kimi-dark')} className="model-client-kimi-dark" alt="" />}
        </>
      )}
      {badge && (
        <svg className="model-client-badge" viewBox="0 0 12 12" fill="none" stroke="currentColor">
          {badge === 'terminal' ? (
            <path d="m2 3 2.5 3L2 9m4 0h4" />
          ) : (
            <path d="M1 2h10v6H1zM6 8v2m-2 0h4" />
          )}
        </svg>
      )}
    </span>
  );
}
