// Copyright 2026 The Oppia Authors. All Rights Reserved.
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//      http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS-IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ExecutionContext,
  ExecutionContextValidationError,
  Trigger
} from '../../src/core';
import { RepositoryContext } from '../../src/types';

/**
 * Builds a valid execution context carrying `trigger`.
 *
 * @param {Trigger} trigger - The trigger to validate.
 * @returns {ExecutionContext} A context with that trigger.
 */
function contextFor(trigger: Trigger): ExecutionContext {
  return new ExecutionContext(
    trigger,
    {},
    new RepositoryContext('oppia', 'oppiabot', 'develop')
  );
}

describe('Trigger', () => {
  describe('plain data', () => {
    it('accepts a plain object with an event and an action', () => {
      const trigger: Trigger = { event: 'pull_request', action: 'opened' };
      const context = contextFor(trigger);
      assert.strictEqual(context.trigger, trigger);
      assert.doesNotThrow(() => context.validate());
    });

    it('accepts a plain object with only an event', () => {
      const trigger: Trigger = { event: 'schedule' };
      assert.doesNotThrow(() => contextFor(trigger).validate());
    });

    it('is a data interface with no matching or key methods', () => {
      const trigger: Trigger = { event: 'pull_request', action: 'opened' };
      const asRecord = trigger as unknown as Record<string, unknown>;
      assert.strictEqual(asRecord.matches, undefined);
      assert.strictEqual(asRecord.toKey, undefined);
    });
  });

  describe('structural validation in ExecutionContext', () => {
    it('rejects an empty event', () => {
      const context = contextFor({ event: '' });
      assert.throws(
        () => context.validate(),
        (err: Error) => (
          err instanceof ExecutionContextValidationError &&
          err.message.includes('invalid trigger') &&
          err.message.includes('event')
        )
      );
    });

    it('rejects a null event', () => {
      const context = contextFor({ event: null as unknown as string });
      assert.throws(
        () => context.validate(),
        (err: Error) => err instanceof ExecutionContextValidationError
      );
    });

    it('rejects an empty action', () => {
      const context = contextFor({ event: 'pull_request', action: '' });
      assert.throws(
        () => context.validate(),
        (err: Error) => (
          err instanceof ExecutionContextValidationError &&
          err.message.includes('invalid trigger') &&
          err.message.includes('action')
        )
      );
    });

    it('rejects a null action', () => {
      const context = contextFor({
        event: 'pull_request',
        action: null as unknown as string
      });
      assert.throws(
        () => context.validate(),
        (err: Error) => err instanceof ExecutionContextValidationError
      );
    });

    it('rejects a missing trigger', () => {
      const context = contextFor({ event: 'pull_request' });
      (context as unknown as { trigger: unknown }).trigger = undefined;
      assert.throws(
        () => context.validate(),
        (err: Error) => (
          err instanceof ExecutionContextValidationError &&
          err.message.includes('must define a trigger')
        )
      );
    });
  });
});
