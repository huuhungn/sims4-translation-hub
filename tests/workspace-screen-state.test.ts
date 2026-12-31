import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { useWorkspaceScreenState } from '../hooks/workspace/useWorkspaceScreenState';

type Input = Parameters<typeof useWorkspaceScreenState>[0];

function getScreenState(input: Partial<Input>) {
  const Probe = () =>
    useWorkspaceScreenState({
      optionsLoading: false,
      optionsError: null,
      listError: null,
      isEmptyModScope: false,
      isEmptyModProject: false,
      selectedProjectId: null,
      selectedFileId: null,
      syncingWorkspace: false,
      listState: { kind: 'idle' },
      emptyReason: 'none',
      hasLoadedWorkspace: false,
      ...input,
    });
  return renderToStaticMarkup(createElement(Probe));
}

test('failed scope options show the error screen instead of an endless spinner', () => {
  assert.equal(getScreenState({ optionsError: 'HTTP 500' }), 'error');
});

test('an unresolved scope waits while nothing failed, and a retry shows the loading screen', () => {
  assert.equal(getScreenState({}), 'scope_unresolved');
  assert.equal(getScreenState({ optionsLoading: true }), 'loading');
});

test('rows that are already loaded stay on screen when the options fail', () => {
  assert.equal(getScreenState({ optionsError: 'HTTP 500', hasLoadedWorkspace: true }), 'ready');
});

test('a mod project without files says so instead of an endless spinner', () => {
  assert.equal(getScreenState({ selectedProjectId: 'p1', isEmptyModProject: true }), 'empty_mod_project');
  assert.equal(getScreenState({ selectedProjectId: 'p1', isEmptyModProject: true, optionsLoading: true }), 'loading');
});
