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
  OppiabotPlugin,
  PluginResolutionError,
  PluginResult,
  PluginRegistry,
  Trigger
} from '../../src/core';
import {
  ConfigSchema,
  PluginConfiguration,
  RepositoryConfiguration,
  RepositoryContext
} from '../../src/types';
import {
  createExecutionContext,
  createRepositoryConfiguration
} from './testHelpers';

/**
 * Creates a stub plugin for test purposes.
 *
 * @param {string} name - The plugin name.
 * @param {Trigger[]} triggers - The triggers the plugin applies to.
 * @param {ConfigSchema} [configSchema] - The schema declared by the plugin.
 * @returns {OppiabotPlugin} A stub plugin.
 */
function createStubPlugin(
  name: string,
  triggers: readonly Trigger[],
  configSchema: ConfigSchema = new ConfigSchema({}, [])
): OppiabotPlugin {
  return {
    name: name,
    configSchema: configSchema,
    canHandle: (context) => triggers.some((trigger) => (
      context.trigger.event === trigger.event &&
      (trigger.action === undefined ||
        context.trigger.action === trigger.action)
    )),
    async execute(_context: ExecutionContext): Promise<PluginResult> {
      return {
        actions: [],
        message: name,
        success: true,
      };
    },
  };
}

describe('PluginRegistry', () => {
  describe('registration', () => {
    it('stores registered plugins and returns their metadata', () => {
      const registry = new PluginRegistry();
      const plugin = createStubPlugin(
        'pr-check',
        [{ event: 'pull_request', action: 'opened' }]
      );
      registry.register(plugin);

      assert.strictEqual(registry.getAllPlugins().length, 1);
      const metadata = registry.getRegistration('pr-check');
      assert.strictEqual(metadata?.name, 'pr-check');
      assert.strictEqual(metadata?.configSchema, plugin.configSchema);
      assert.strictEqual(registry.getRegistration('missing'), undefined);
    });

    it('rejects duplicate plugin registration', () => {
      const registry = new PluginRegistry();
      registry.register(createStubPlugin('dup', []));
      assert.throws(
        () => registry.register(createStubPlugin('dup', [])),
        (err) => (
          err instanceof PluginResolutionError &&
          err.message.includes('dup')
        )
      );
    });
  });

  describe('resolvePlugins', () => {
    it('returns enabled plugins in registration order', () => {
      const registry = new PluginRegistry();
      registry.register(createStubPlugin('first', []));
      registry.register(createStubPlugin('second', []));
      registry.register(createStubPlugin('third', []));

      const resolved = registry.resolvePlugins(createExecutionContext(
        { event: 'pull_request', action: 'opened' },
        {
          configuration: createRepositoryConfiguration({
            'first': { enabled: true },
            'third': { enabled: true },
            'second': { enabled: true }
          })
        }
      ));
      assert.deepStrictEqual(
        resolved.map((plugin) => plugin.name),
        ['first', 'second', 'third']
      );
    });

    it('does not call canHandle when resolving enabled plugins', () => {
      const registry = new PluginRegistry();
      let calls = 0;
      registry.register({
        name: 'counted',
        configSchema: new ConfigSchema({}, []),
        canHandle: () => {
          calls++;
          return true;
        },
        execute: async () => ({ actions: [], message: '', success: true })
      });

      registry.resolvePlugins(createExecutionContext(
        { event: 'pull_request', action: 'opened' },
        {
          configuration: createRepositoryConfiguration({
            'counted': { enabled: true }
          })
        }
      ));

      assert.strictEqual(calls, 0);
    });

    it('does not resolve a plugin the repository has not configured', () => {
      const registry = new PluginRegistry();
      registry.register(createStubPlugin('opened-check', [
        { event: 'pull_request', action: 'opened' },
      ]));

      const resolved = registry.resolvePlugins(createExecutionContext(
        { event: 'pull_request', action: 'opened' }
      ));
      assert.deepStrictEqual(resolved, []);
    });

    it('does not resolve a plugin configured with enabled: false', () => {
      const registry = new PluginRegistry();
      registry.register(createStubPlugin('opened-check', [
        { event: 'pull_request', action: 'opened' },
      ]));

      const resolved = registry.resolvePlugins(createExecutionContext(
        { event: 'pull_request', action: 'opened' },
        {
          configuration: createRepositoryConfiguration({
            'opened-check': { enabled: false }
          })
        }
      ));
      assert.deepStrictEqual(resolved, []);
    });

    it('does not resolve plugins when the context carries no configuration', () => {
      const registry = new PluginRegistry();
      registry.register(createStubPlugin('opened-check', [
        { event: 'pull_request', action: 'opened' },
      ]));

      const context = new ExecutionContext(
        { event: 'pull_request', action: 'opened' },
        {},
        new RepositoryContext('oppia', 'oppiabot', 'develop')
      );
      assert.deepStrictEqual(registry.resolvePlugins(context), []);
    });

    it('ignores a configured plugin that is not registered', () => {
      const registry = new PluginRegistry();
      registry.register(createStubPlugin('opened-check', [
        { event: 'pull_request', action: 'opened' },
      ]));

      const resolved = registry.resolvePlugins(createExecutionContext(
        { event: 'pull_request', action: 'opened' },
        {
          configuration: createRepositoryConfiguration({
            'opened-check': { enabled: true },
            'not-yet-registered': { enabled: true }
          })
        }
      ));
      assert.deepStrictEqual(
        resolved.map((plugin) => plugin.name),
        ['opened-check']
      );
    });

    it('validates enabled settings before applicability is checked', () => {
      const registry = new PluginRegistry();
      let canHandleCalls = 0;
      registry.register({
        name: 'needs-settings',
        configSchema: new ConfigSchema(
          { stale_days: { type: 'number' } },
          ['stale_days']
        ),
        canHandle: () => {
          canHandleCalls++;
          return false;
        },
        execute: async () => ({ actions: [], message: '', success: true })
      });

      assert.throws(
        () => registry.resolvePlugins(createExecutionContext(
          { event: 'pull_request', action: 'opened' },
          {
            configuration: createRepositoryConfiguration({
              'needs-settings': { enabled: true, settings: {} }
            })
          }
        )),
        (err) => (
          err instanceof PluginResolutionError &&
          err.message.includes('needs-settings')
        )
      );
      assert.strictEqual(canHandleCalls, 0);
    });

    it('does not resolve a plugin whose configuration entry is null', () => {
      const registry = new PluginRegistry();
      registry.register(
        createStubPlugin('opened-check', [
          { event: 'pull_request', action: 'opened' },
        ])
      );

      const context = new ExecutionContext(
        { event: 'pull_request', action: 'opened' },
        {},
        new RepositoryContext('oppia', 'oppiabot', 'develop'),
        new RepositoryConfiguration('1.0', {
          'opened-check': null as unknown as PluginConfiguration
        })
      );
      assert.deepStrictEqual(registry.resolvePlugins(context), []);
    });
  });
});
