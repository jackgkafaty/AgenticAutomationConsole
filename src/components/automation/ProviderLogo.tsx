import { AiModelIcon, CpuIcon } from '@primer/octicons-react';
import { useState } from 'react';
import styles from './ProviderLogo.module.scss';

// The same SVG logos GitHub's own model picker shows, served by GitHub.
const LOGO_BASE = 'https://github.com/images/modules/marketplace/models/families/';
const LOGOS: Record<string, string> = {
  Anthropic: 'anthropic.svg',
  Google: 'gemini.svg',
  Microsoft: 'microsoft.svg',
  OpenAI: 'openai-logo.svg',
  xAI: 'xai.svg',
};

/** The model provider's logo, Copilot Fusion's icon when GitHub picks the model, and a chip for anything else. */
export function ProviderLogo({ provider, size = 16 }: { provider?: string; size?: number }) {
  const file = provider ? LOGOS[provider] : undefined;
  const src = file ? `${LOGO_BASE}${file}?size=${size * 2}` : '';
  const [failed, setFailed] = useState('');
  if (provider === undefined) return <AiModelIcon size={size} />;
  if (!src || failed === src) return <CpuIcon size={size} />;
  return (
    <img
      className={styles.logo}
      src={src}
      width={size}
      height={size}
      alt=""
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(src)}
    />
  );
}
