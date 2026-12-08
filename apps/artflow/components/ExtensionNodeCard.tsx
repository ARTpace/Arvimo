import React, { useSyncExternalStore } from 'react';
import {
  getExtensionNodeAvailability, getExtensionRendererSnapshot, subscribeExtensionRenderer,
} from '../plugin-runtime/extension-renderer';
import { extensionSchemaProvider } from '../plugin-runtime/extension-renderer';
import type { Element } from '../types';

const displayValue = (value: unknown): string => {
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return String(Math.round(value * 100) / 100);
  const text = String(value);
  return text.length > 48 ? `${text.slice(0, 48)}…` : text;
};

/**
 * 与 components/cards/card-ui.tsx 的规范保持一致：中性描边徽标 + 13px 标题 +
 * 统一 token（--bp-card-bg / --bp-border / --bp-text-*），不再写死十六进制色。
 */
const BADGE: React.CSSProperties = {
  flexShrink: 0, borderRadius: 3, border: '1px solid var(--bp-border, #3f3f46)',
  padding: '1px 5px', fontSize: 9, lineHeight: '14px', fontWeight: 600,
  letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--bp-text-muted, #a1a1aa)',
};

/**
 * Generic schema-driven preview for declarative extension nodes.
 * No per-extension component: the host renders whatever the installed schema declares.
 */
export const ExtensionNodeCard: React.FC<{ element: Element; isSelected?: boolean }> = ({ element, isSelected }) => {
  useSyncExternalStore(subscribeExtensionRenderer, getExtensionRendererSnapshot);
  const record = element as unknown as Record<string, unknown>;
  const availability = getExtensionNodeAvailability(element.type);
  const stored = record.extensionData as Record<string, unknown> | undefined;
  const storedVersion = typeof record.extensionSchemaVersion === 'number' ? record.extensionSchemaVersion : undefined;
  const schema = extensionSchemaProvider(element.type);
  const width = typeof record.width === 'number' ? record.width : 200;
  const height = typeof record.height === 'number' ? record.height : 120;

  const frame: React.CSSProperties = {
    width: '100%', height: '100%', borderRadius: 'var(--bp-radius-card, 12px)',
    border: `1px solid ${isSelected ? 'var(--bp-accent, #8b5cf6)' : 'var(--bp-border, #3f3f46)'}`,
    background: availability === 'available'
      ? 'var(--bp-card-bg, #18181b)'
      : 'repeating-linear-gradient(45deg, var(--bp-card-bg, #18181b), var(--bp-card-bg, #18181b) 12px, rgba(127,127,127,0.06) 12px, rgba(127,127,127,0.06) 24px)',
    color: 'var(--bp-text-primary, #e4e4e7)', padding: '10px 12px', boxSizing: 'border-box', overflow: 'hidden',
    display: 'flex', flexDirection: 'column', gap: 6, fontFamily: 'ui-sans-serif, system-ui, sans-serif',
  };

  if (availability !== 'available') {
    return (
      <div style={frame} data-extension-missing={availability}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
          <span style={BADGE}>{availability === 'disabled' ? 'DISABLED' : 'MISSING'}</span>
          <span style={{ fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{element.type}</span>
        </div>
        <div style={{ fontSize: 11, color: 'var(--bp-text-muted, #a1a1aa)' }}>
          {availability === 'disabled' ? 'Extension is installed but disabled — node data is preserved.' : 'Extension is not installed — node data is preserved.'}
        </div>
        {stored && Object.keys(stored).length > 0 && (
          <pre style={{ margin: 0, fontSize: 10, color: 'var(--bp-text-muted, #71717a)', overflow: 'hidden', whiteSpace: 'pre-wrap', maxHeight: '40%' }}>{JSON.stringify(stored).slice(0, 220)}</pre>
        )}
      </div>
    );
  }

  const entries = Object.entries(schema.fields);
  return (
    <div style={frame} data-extension-node={schema.typeId} data-schema-version={schema.version}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
        <span style={BADGE}>{schema.typeId.split('.').pop()?.slice(0, 12) || 'NODE'}</span>
        <span style={{ fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {schema.title}
        </span>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 3, overflow: 'hidden' }}>
        {entries.slice(0, 6).map(([key, field]) => (
          <div key={key} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 11 }}>
            <span style={{ color: 'var(--bp-text-muted, #a1a1aa)', flexShrink: 0 }}>{key}</span>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{stored && key in stored ? displayValue(stored[key]) : field.default !== undefined ? displayValue(field.default) : '—'}</span>
          </div>
        ))}
      </div>
      {storedVersion !== undefined && storedVersion !== schema.version && (
        <div style={{ fontSize: 10, color: 'var(--bp-warning, #fbbf24)' }}>v{storedVersion} → v{schema.version} (migrates on next edit)</div>
      )}
    </div>
  );
};
