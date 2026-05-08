'use client';

import React, { useMemo, useRef, useState } from 'react';
import {
  buildTokenSuffixTemplate,
  buildTokenTemplate,
  searchSuffixSuggestions,
  searchTokenSuggestions,
  type TokenSuggestion,
} from '@/lib/tokens';
import { TokenMenu } from './TokenMenu';
import { cn } from '@/lib/utils';

type MenuState =
  | {
      kind: 'token' | 'suffix';
      query: string;
      replaceFrom: number;
      replaceTo: number;
      tokenPrefix?: string;
      tokenBase?: string;
      hasClosingBrace: boolean;
    }
  | null;

type TokenProviderProps = {
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  onKeyDown?: (event: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  disabled?: boolean;
  className?: string;
  spellCheck?: boolean;
  minHeightClassName?: string;
};

function detectMenuState(value: string, caret: number): MenuState {
  if (caret < 0) return null;

  const lastOpenBrace = value.lastIndexOf('{', caret - 1);
  const lastCloseBrace = value.lastIndexOf('}', caret - 1);

  if (lastOpenBrace <= lastCloseBrace) {
    return null;
  }

  const nextChar = value[caret] ?? '';
  const hasClosingBrace = nextChar === '}';
  const rawSegment = value.slice(lastOpenBrace + 1, caret);

  if (rawSegment.includes('|')) {
    const lastPipeIndex = rawSegment.lastIndexOf('|');
    return {
      kind: 'suffix',
      query: rawSegment.slice(lastPipeIndex + 1),
      replaceFrom: lastOpenBrace,
      replaceTo: hasClosingBrace ? caret + 1 : caret,
      tokenBase: rawSegment.slice(0, lastPipeIndex),
      hasClosingBrace,
    };
  }

  const prefixMatch = /^(\d+)\.(.*)$/.exec(rawSegment);
  return {
    kind: 'token',
    query: prefixMatch?.[2] ?? rawSegment,
    replaceFrom: lastOpenBrace,
    replaceTo: hasClosingBrace ? caret + 1 : caret,
    tokenPrefix: prefixMatch?.[1] ?? '0',
    hasClosingBrace,
  };
}

export function TokenProvider({
  value,
  onChange,
  onBlur,
  onKeyDown,
  disabled,
  className,
  spellCheck,
  minHeightClassName,
}: TokenProviderProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [menuState, setMenuState] = useState<MenuState>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);

  const suggestions = useMemo(() => {
    if (!menuState) return [];
    return menuState.kind === 'token'
      ? searchTokenSuggestions(menuState.query).slice(0, 12)
      : searchSuffixSuggestions(menuState.query).slice(0, 8);
  }, [menuState]);

  const refreshMenuState = (nextValue: string, caret = textareaRef.current?.selectionStart ?? -1) => {
    const nextState = detectMenuState(nextValue, caret);
    setMenuState(nextState);
    setSelectedIndex(0);
  };

  const applySuggestion = (item: TokenSuggestion) => {
    if (!menuState || !textareaRef.current) return;

    const before = value.slice(0, menuState.replaceFrom);
    const after = value.slice(menuState.replaceTo);

    const insertion =
      menuState.kind === 'token'
        ? buildTokenTemplate(item.value, Number(menuState.tokenPrefix ?? '0'))
        : buildTokenSuffixTemplate(`{${menuState.tokenBase ?? ''}}`, item.value);

    const nextValue = `${before}${insertion}${after}`;
    const nextCaret = before.length + insertion.length;

    onChange(nextValue);
    setMenuState(null);

    window.requestAnimationFrame(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(nextCaret, nextCaret);
    });
  };

  return (
    <div className="relative">
      <textarea
        ref={textareaRef}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
          refreshMenuState(event.target.value, event.target.selectionStart);
        }}
        onClick={(event) => {
          refreshMenuState(event.currentTarget.value, event.currentTarget.selectionStart);
        }}
        onKeyDown={(event) => {
          if (menuState && suggestions.length > 0) {
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setSelectedIndex((current) => (current + 1) % suggestions.length);
              return;
            }

            if (event.key === 'ArrowUp') {
              event.preventDefault();
              setSelectedIndex((current) => (current - 1 + suggestions.length) % suggestions.length);
              return;
            }

            if (event.key === 'Enter' || event.key === 'Tab') {
              if (!event.ctrlKey && !event.metaKey) {
                event.preventDefault();
                applySuggestion(suggestions[selectedIndex]);
                return;
              }
            }

            if (event.key === 'Escape') {
              event.preventDefault();
              setMenuState(null);
              return;
            }
          }

          onKeyDown?.(event);
        }}
        onBlur={() => {
          window.setTimeout(() => setMenuState(null), 120);
          onBlur?.();
        }}
        disabled={disabled}
        className={cn(
          'w-full rounded-2xl border border-border bg-background px-4 py-4 font-mono text-base leading-relaxed text-foreground outline-none transition focus:border-blue-500/40 focus:ring-2 focus:ring-blue-500/20',
          minHeightClassName,
          className
        )}
        spellCheck={spellCheck}
      />
      <TokenMenu items={suggestions} selectedIndex={selectedIndex} onSelect={applySuggestion} />
    </div>
  );
}
