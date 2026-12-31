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
 * @fileoverview Repository configuration domain objects.
 */

/**
 * Represents the validation rule for a single configuration field.
 *
 * A property descriptor defines the expected type and, when provided, the
 * allowed values for a configuration field.
 */
export interface ConfigSchemaProperty {
  type: 'string' | 'number' | 'boolean' | 'object';
  enum?: Array<string | number>;
}

/**
 * Represents the validation schema used by a plugin to validate its
 * repository-specific configuration.
 *
 * Each repository supplies its own .github/oppiabot.yml. TypeScript cannot
 * check these files when Oppiabot is built, so we validate their contents
 * at runtime before passing settings to plugins.
 */
export class ConfigSchema {
  constructor(
    /**
     * The supported configuration fields and their validation rules, keyed by
     * field name. Each entry is the rule for one field: its expected type and,
     * when the field accepts only a fixed set of values, that set. See
     * `ConfigSchemaProperty` for the rule's shape.
     */
    public readonly propertySpecs: Record<string, ConfigSchemaProperty>,
    /**
     * Defines the required configuration fields for the plugin.
     */
    public readonly required: string[]
  ) {}

  /**
   * Validates plugin configuration against the schema.
   *
   * @param {Record<string, unknown>} config - Plugin-specific configuration
   *   values to validate.
   * @param {string} pluginName - Plugin whose settings are being validated.
   * @throws {ConfigurationValidationError} if the configuration does not
   *   satisfy the schema requirements.
   */
  validate(config: Record<string, unknown>, pluginName: string): void {
    for (const field of this.required) {
      if (!Object.hasOwn(config, field)) {
        throw new ConfigurationValidationError(
          `Plugin ${pluginName} is missing required field ${field}.`
        );
      }
    }
    for (const [key, value] of Object.entries(config)) {
      if (!Object.hasOwn(this.propertySpecs, key)) {
        throw new ConfigurationValidationError(
          `Plugin ${pluginName} does not support field ${key}.`
        );
      }
      this.validateFieldValue(key, value, pluginName);
    }
  }

  /**
   * Validates a single configuration field value against its schema rule.
   *
   * @param {string} key - The name of the configuration field.
   * @param {unknown} value - The value of the configuration field.
   * @param {string} pluginName - Plugin that defines this field.
   * @throws {ConfigurationValidationError} if the value does not satisfy the
   *   field's schema rule.
   */
  private validateFieldValue(
      key: string, value: unknown, pluginName: string
  ): void {
    const property = this.propertySpecs[key];
    if (
      property.type !== undefined &&
      (value === null || typeof value !== property.type)
    ) {
      throw new ConfigurationValidationError(
        `Plugin ${pluginName} field ${key} must be of type ${property.type}, ` +
        `received ${value === null ? 'null' : typeof value}.`
      );
    }
    if (
      property.enum !== undefined && !property.enum.includes(value as never)
    ) {
      throw new ConfigurationValidationError(
        `Plugin ${pluginName} field ${key} must be one of ` +
        `${property.enum.join(', ')}, received ${JSON.stringify(value)}.`
      );
    }
  }
}

/**
 * Represents repository-specific configuration for a plugin.
 */
export interface PluginConfiguration {
  /** Whether the plugin is enabled for the repository. */
  enabled: boolean;
  /** Whether the plugin should execute in Dry-Run mode. */
  dryRun: boolean;
  /** Plugin-specific configuration values. */
  settings: Record<string, unknown>;
}

/** Checks the shape of a mapping loaded from the repository configuration. */
function isNonArrayObject(value: unknown): boolean {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Represents the Oppiabot configuration for a repository, loaded from
 * .github/oppiabot.yml.
 */
export class RepositoryConfiguration {
  constructor(
    /**
     * Version of the Oppiabot configuration schema.
     */
    public readonly version: string,
    /**
     * Plugin-specific configuration loaded from .github/oppiabot.yml.
     */
    public readonly pluginConfigs: Record<string, PluginConfiguration>
  ) {}

  /**
   * Validates the version and the structure of every configured plugin.
   *
   * @param {Record<string, ConfigSchema>} [pluginConfigSchemas] - Schemas
   *   to apply to enabled plugins, keyed by plugin name.
   * @throws {ConfigurationValidationError} if the configuration or the
   *   schema map is invalid, or if an enabled plugin fails its schema.
   */
  validate(pluginConfigSchemas: Record<string, ConfigSchema> = {}): void {
    if (typeof this.version !== 'string' || this.version.trim() === '') {
      throw new ConfigurationValidationError(
        'The repository configuration must define a nonempty string version.'
      );
    }
    if (!isNonArrayObject(this.pluginConfigs)) {
      throw new ConfigurationValidationError(
        'The repository configuration must define a pluginConfigs object.'
      );
    }
    if (!isNonArrayObject(pluginConfigSchemas)) {
      throw new ConfigurationValidationError(
        'The pluginConfigSchemas argument must be an object.'
      );
    }
    for (const [name, config] of Object.entries(this.pluginConfigs)) {
      const schema = Object.hasOwn(pluginConfigSchemas, name) ?
        pluginConfigSchemas[name] : undefined;
      this.validatePluginConfiguration(name, config, schema);
    }
  }

  /**
   * Returns the configuration associated with a specific plugin.
   *
   * @param {string} pluginName - Name of the plugin.
   * @param {ConfigSchema} [configSchema] - Schema to apply if enabled.
   * @returns {PluginConfiguration | undefined} Configuration associated with
   *   the requested plugin, or undefined if the plugin is not configured.
   * @throws {ConfigurationValidationError} if the configured entry is invalid.
   */
  getPluginConfiguration(
      pluginName: string, configSchema?: ConfigSchema
  ): PluginConfiguration | undefined {
    if (
      !isNonArrayObject(this.pluginConfigs) ||
      !Object.hasOwn(this.pluginConfigs, pluginName)
    ) {
      return undefined;
    }
    const config = this.pluginConfigs[pluginName];
    this.validatePluginConfiguration(pluginName, config, configSchema);
    return config;
  }

  /**
   * Checks the structure even for disabled plugins. Only enabled plugins
   * need settings that satisfy their schema.
   */
  private validatePluginConfiguration(
      pluginName: string, config: PluginConfiguration, schema?: ConfigSchema
  ): void {
    if (!isNonArrayObject(config)) {
      throw new ConfigurationValidationError(
        `The configuration for plugin ${pluginName} must be an object.`
      );
    }
    for (const field of ['enabled', 'dryRun'] as const) {
      if (typeof config[field] !== 'boolean') {
        throw new ConfigurationValidationError(
          `Plugin ${pluginName} must define a boolean ${field} field.`
        );
      }
    }
    if (!isNonArrayObject(config.settings)) {
      throw new ConfigurationValidationError(
        `Plugin ${pluginName} must define a settings object.`
      );
    }
    if (config.enabled && schema !== undefined) {
      if (schema === null || typeof schema.validate !== 'function') {
        throw new ConfigurationValidationError(
          `Plugin ${pluginName} must supply a valid ConfigSchema.`
        );
      }
      schema.validate(config.settings, pluginName);
    }
  }
}

/**
 * Error thrown when repository configuration does not satisfy the Oppiabot
 * configuration schema.
 */
export class ConfigurationValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigurationValidationError';
  }
}
