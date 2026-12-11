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
 * @fileoverview Plugin registration and enablement resolution.
 */

import { OppiabotPlugin, PluginResolutionError }
  from './plugin';
import { ExecutionContext } from './execution_context';
import { PluginConfiguration } from '../types/repository_configuration';

/**
 * Maintains the list of available Oppiabot plugins and resolves the plugins
 * enabled for a given execution.
 *
 * Plugins are explicitly registered during application initialization, each
 * with a name, configuration schema, applicability check, and execute handler.
 *
 * The registry owns registration order, enablement filtering, and validation
 * of enabled plugins' settings. It does not decide applicability: the Core
 * Engine calls each enabled plugin's `canHandle()` once and coordinates
 * selection and execution.
 */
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
   * Returns the registration metadata of a registered plugin.
   *
   * @param {string} name - Name of the plugin.
   * @returns {Pick<OppiabotPlugin, 'name' | 'configSchema'> | undefined} The plugin registration
   *   metadata, or undefined if no plugin with the given name is registered.
   */
  getRegistration(name: string): Pick<OppiabotPlugin, 'name' | 'configSchema'> | undefined {
    const plugin = this.pluginsByName.get(name);
    if (plugin === undefined) {
      return undefined;
    }
    return this.toRegistrationMetadata(plugin);
  }

  /**
   * Returns all registered plugins.
   *
   * @returns {OppiabotPlugin[]} All registered plugins.
   */
  getAllPlugins(): OppiabotPlugin[] {
    return Array.from(this.pluginsByName.values());
  }

  /**
   * Returns the registered plugins enabled for the current execution.
   *
   * A plugin is returned when the repository configuration declares it with
   * `enabled: true` and its settings satisfy the schema the plugin registered.
   * A context without a configuration enables nothing; a plugin absent from
   * the configuration, or configured with `enabled: false`, is not returned.
   * Only registered plugins are considered, so configuration may declare a
   * plugin before it is registered.
   *
   * Applicability is not decided here: the Core Engine calls `canHandle()` on
   * each returned plugin. Plugins are returned in registration order.
   *
   * @param {ExecutionContext} context - Execution context carrying the
   *   repository configuration that enables plugins.
   * @returns {OppiabotPlugin[]} The enabled plugins, in registration order.
   * @throws {PluginResolutionError} if an enabled plugin's configuration
   *   cannot be resolved against the schema the plugin registered.
   */
  resolvePlugins(context: ExecutionContext): OppiabotPlugin[] {
    const enabledPlugins: OppiabotPlugin[] = [];
    for (const plugin of this.getAllPlugins()) {
      if (this.isEnabled(plugin, context)) {
        enabledPlugins.push(plugin);
      }
    }
    return enabledPlugins;
  }

  /**
   * Returns whether the repository configuration enables a plugin.
   *
   * A plugin is enabled only when the configuration declares it with the
   * literal value `enabled: true`. Any other value, including a malformed one
   * such as a string, is not treated as enabled; malformed configuration is
   * rejected upstream by `ExecutionContext.validate()`. A context without a
   * configuration enables nothing.
   *
   * When the context has been validated, a present configuration is already
   * structurally valid, so this method only validates the plugin's own
   * settings against the schema the plugin registered.
   *
   * @param {OppiabotPlugin} plugin - The registered plugin.
   * @param {ExecutionContext} context - The execution context.
   * @returns {boolean} Whether the plugin is enabled for this execution.
   * @throws {PluginResolutionError} if the plugin is enabled but its settings
   *   do not satisfy the schema the plugin registered.
   */
  private isEnabled(
    plugin: OppiabotPlugin,
    context: ExecutionContext
  ): boolean {
    const configuration = context.configuration;
    if (configuration === undefined || configuration === null) {
      return false;
    }
    if (
      !Object.prototype.hasOwnProperty.call(configuration.plugins, plugin.name)
    ) {
      return false;
    }
    const declaredConfiguration = configuration.plugins[plugin.name] as
      PluginConfiguration | null | undefined;
    if (
      declaredConfiguration === null ||
      declaredConfiguration === undefined ||
      declaredConfiguration.enabled !== true
    ) {
      return false;
    }
    try {
      configuration.getPluginConfiguration(
        plugin.name,
        { [plugin.name]: plugin.configSchema }
      );
    } catch (error) {
      const errorMessage = (
        error instanceof Error ? error.message : String(error)
      );
      throw new PluginResolutionError(
        `Could not resolve plugin '${plugin.name}': ${errorMessage}`
      );
    }
    return true;
  }

  /**
   * Converts a plugin into its registration metadata representation.
   *
   * @param {OppiabotPlugin} plugin - The plugin to convert.
   * @returns {Pick<OppiabotPlugin, 'name' | 'configSchema'>} The plugin registration metadata.
   */
  private toRegistrationMetadata(
    plugin: OppiabotPlugin
  ): Pick<OppiabotPlugin, 'name' | 'configSchema'> {
    return {
      name: plugin.name,
      configSchema: plugin.configSchema,
    };
  }
}
