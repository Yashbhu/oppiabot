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
} from './execution_context';
import {
  ConfigurationValidationError,
  PluginConfiguration,
  RepositoryConfiguration,
  RepositoryContext,
  RepositoryContextValidationError
} from '../models';
import { createExecutionContext } from '../../spec/core/testHelpers';

describe('ExecutionContext.validate', () => {
  const trigger = { event: 'pull_request', action: 'opened' };
  const repository = new RepositoryContext('oppia', 'oppiabot', 'develop');

  function assertInvalid(context: ExecutionContext, field: string): void {
    assert.throws(
      () => context.validate(),
      (err) => (
        err instanceof ExecutionContextValidationError &&
        err.message.includes(field)
      )
    );
  }

  it('accepts a fully populated execution context', () => {
    const configuration = new RepositoryConfiguration('1.0', {
      stale: { enabled: true, dryRun: false, settings: { stale_days: 7 } }
    });
    const context = new ExecutionContext(
      trigger, { number: 1 }, repository, configuration, 'delivery-123'
    );
    assert.doesNotThrow(() => context.validate());
  });

  it('accepts a trigger without an action', () => {
    const context = createExecutionContext({ event: 'push' });
    assert.doesNotThrow(() => context.validate());
  });

  it('accepts a context without configuration', () => {
    const context = new ExecutionContext(trigger, {}, repository);
    assert.doesNotThrow(() => context.validate());
  });

  for (const value of [null, undefined]) {
    it(`rejects a ${value} trigger`, () => {
      const context = createExecutionContext(value as unknown as Trigger);
      assertInvalid(context, 'trigger');
    });

    it(`rejects a ${value} repository`, () => {
      const context = new ExecutionContext(
        trigger, {}, value as unknown as RepositoryContext
      );
      assertInvalid(context, 'repository');
    });
  }

  for (const value of ['', '   ', null, 1]) {
    it(`rejects trigger.event set to ${JSON.stringify(value)}`, () => {
      const context = createExecutionContext({ event: value as string });
      assertInvalid(context, 'trigger.event');
    });

    it(`rejects trigger.action set to ${JSON.stringify(value)}`, () => {
      const context = createExecutionContext({
        event: 'pull_request', action: value as string
      });
      assertInvalid(context, 'trigger.action');
    });
  }

  it('rejects a null configuration', () => {
    const context = new ExecutionContext(
      trigger, {}, repository, null as unknown as RepositoryConfiguration
    );
    assertInvalid(context, 'configuration');
  });

  it('preserves the repository validation error as the cause', () => {
    const context = createExecutionContext(trigger, {
      repository: new RepositoryContext('', 'oppiabot', 'develop')
    });
    assert.throws(
      () => context.validate(),
      (err) => (
        err instanceof ExecutionContextValidationError &&
        err.message.includes('invalid repository') &&
        err.message.includes('owner') &&
        err.cause instanceof RepositoryContextValidationError
      )
    );
  });

  it('preserves the configuration validation error as the cause', () => {
    const context = createExecutionContext(trigger, {
      configuration: new RepositoryConfiguration('', {})
    });
    assert.throws(
      () => context.validate(),
      (err) => (
        err instanceof ExecutionContextValidationError &&
        err.message.includes('invalid configuration') &&
        err.message.includes('version') &&
        err.cause instanceof ConfigurationValidationError
      )
    );
  });

  it('checks plugin structure when no schemas are supplied', () => {
    const context = createExecutionContext(trigger, {
      configuration: new RepositoryConfiguration('1.0', {
        stale: {
          enabled: 'yes', dryRun: false, settings: {}
        } as unknown as PluginConfiguration
      })
    });
    assertInvalid(context, 'stale');
  });
});
