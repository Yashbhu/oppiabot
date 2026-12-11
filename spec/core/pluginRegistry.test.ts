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
  OppiabotPlugin,
  PluginResolutionError,
  PluginResult,
  PluginRegistry
} from '../../src/core';
import { ConfigSchema } from '../../src/types';
import { ExecutionContext } from '../../src/core';

/**
 * Creates a stub plugin for test purposes.
 *
 * @param {string} name - The plugin name.
 * @returns {OppiabotPlugin} A stub plugin.
 */
function createStubPlugin(name: string): OppiabotPlugin {
  return {
    name: name,
    canHandle: () => true,
    configSchema: new ConfigSchema({}, []),
    async execute(context: ExecutionContext): Promise<PluginResult> {
      return {
        actions: [],
        message: name,
        success: true,
      };
    },
  };
}

describe('PluginRegistry', () => {
  it('returns registered plugins in registration order', () => {
    const registry = new PluginRegistry();
    const first = createStubPlugin('first');
    const second = createStubPlugin('second');
    registry.register(first);
    registry.register(second);

    assert.deepStrictEqual(registry.getAllPlugins(), [first, second]);
  });

  it('rejects duplicate plugin registration', () => {
    const registry = new PluginRegistry();
    registry.register(createStubPlugin('dup'));
    assert.throws(
      () => registry.register(createStubPlugin('dup')),
      (err) => (
        err instanceof PluginResolutionError &&
        err.message.includes('dup')
      )
    );
  });
});
