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

/**
 * @fileoverview Plugin registration.
 */

import { OppiabotPlugin, PluginResolutionError }
  from './plugin';

/** Stores explicitly registered plugins in registration order. */
export class PluginRegistry {
  private readonly pluginsByName: Map<string, OppiabotPlugin>;

  constructor() {
    this.pluginsByName = new Map<string, OppiabotPlugin>();
  }

  /**
   * Registers a plugin with the registry.
   *
   * @param {OppiabotPlugin} plugin - The plugin to register.
   * @throws {PluginResolutionError} if a plugin with the same name is already
   *   registered.
   */
  register(plugin: OppiabotPlugin): void {
    if (this.pluginsByName.has(plugin.name)) {
      throw new PluginResolutionError(
        `A plugin named '${plugin.name}' is already registered.`
      );
    }
    this.pluginsByName.set(plugin.name, plugin);
  }

  /**
   * Returns all registered plugins in registration order.
   *
   * @returns {OppiabotPlugin[]} All registered plugins.
   */
  getAllPlugins(): OppiabotPlugin[] {
    return Array.from(this.pluginsByName.values());
  }
}
