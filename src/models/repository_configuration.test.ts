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
  ConfigSchema,
  ConfigurationValidationError,
  PluginConfiguration,
  RepositoryConfiguration
} from './repository_configuration';

describe('ConfigSchema', () => {
  const plugin = 'stale-pr-notifier';
  const schema = new ConfigSchema(
    {
      stale_days: { type: 'number' },
      stale_label: { type: 'string', enum: ['stale', 'inactive'] },
      enabled: { type: 'boolean' },
    },
    ['stale_days']
  );

  it('validates a conforming configuration', () => {
    assert.doesNotThrow(() => {
      schema.validate({
        stale_days: 7,
        stale_label: 'stale',
        enabled: true,
      }, plugin);
    });
  });

  it('throws when a required field is missing', () => {
    assert.throws(
      () => schema.validate({ stale_label: 'stale' }, plugin),
      (err) => (
        err instanceof ConfigurationValidationError &&
        err.message.includes(plugin) &&
        err.message.includes('stale_days')
      )
    );
  });

  it('throws when an unsupported field is provided', () => {
    assert.throws(
      () => schema.validate({ stale_days: 7, unknown_field: 1 }, plugin),
      (err) => (
        err instanceof ConfigurationValidationError &&
        err.message.includes(plugin) &&
        err.message.includes('unknown_field')
      )
    );
  });

  it('throws when a field value has the wrong type', () => {
    assert.throws(
      () => schema.validate({ stale_days: 'seven' }, plugin),
      (err) => (
        err instanceof ConfigurationValidationError &&
        err.message.includes(plugin) &&
        err.message.includes('stale_days')
      )
    );
  });

  it('rejects null for an object-typed field', () => {
    const objectSchema = new ConfigSchema(
      { options: { type: 'object' } },
      []
    );
    assert.throws(
      () => objectSchema.validate({ options: null }, plugin),
      (err) => (
        err instanceof ConfigurationValidationError &&
        err.message.includes(plugin) &&
        err.message.includes('options')
      )
    );
  });

  it('throws when a field value is not in the allowed enum', () => {
    assert.throws(
      () => schema.validate({ stale_days: 7, stale_label: 'urgent' }, plugin),
      (err) => (
        err instanceof ConfigurationValidationError &&
        err.message.includes(plugin) &&
        err.message.includes('stale_label') &&
        err.message.includes('urgent')
      )
    );
  });

  it('accepts an empty schema', () => {
    const emptySchema = new ConfigSchema({}, []);
    assert.doesNotThrow(() => emptySchema.validate({}, plugin));
  });

  it('rejects an inherited Object property as an unsupported field', () => {
    assert.throws(
      () => schema.validate({ stale_days: 7, toString: 'x' }, plugin),
      (err) => (
        err instanceof ConfigurationValidationError &&
        err.message.includes(plugin) &&
        err.message.includes('toString')
      )
    );
  });

  it('does not treat an inherited Object property as a required field', () => {
    const requiredSchema = new ConfigSchema({}, ['constructor']);
    assert.throws(
      () => requiredSchema.validate({}, plugin),
      (err) => (
        err instanceof ConfigurationValidationError &&
        err.message.includes(plugin) &&
        err.message.includes('constructor')
      )
    );
  });
});

describe('RepositoryConfiguration', () => {
  const schema = new ConfigSchema(
    { stale_days: { type: 'number' } }, ['stale_days']
  );
  const plugin = {
    enabled: true, dryRun: false, settings: { stale_days: 7 }
  };

  function assertInvalid(validate: () => void, message: RegExp): void {
    assert.throws(
      validate,
      (err) => (
        err instanceof ConfigurationValidationError &&
        message.test(err.message)
      )
    );
  }

  it('returns undefined for an unconfigured plugin in an empty map', () => {
    const configuration = new RepositoryConfiguration('1.0', {});
    assert.doesNotThrow(() => configuration.validate());
    assert.equal(configuration.getPluginConfiguration('stale'), undefined);
  });

  it('does not return an inherited Object property as a plugin config', () => {
    const configuration = new RepositoryConfiguration('1.0', {});
    assert.equal(
      configuration.getPluginConfiguration('constructor'),
      undefined
    );
    assert.equal(
      configuration.getPluginConfiguration('toString'),
      undefined
    );
  });

  it('ignores inherited schemas for a plugin named constructor', () => {
    const configuration = new RepositoryConfiguration('1.0', {
      constructor: plugin
    });
    assert.doesNotThrow(() => configuration.validate());
    assert.doesNotThrow(() => configuration.validate({}));
    assert.equal(configuration.getPluginConfiguration('constructor'), plugin);
  });

  for (const version of ['', '   ', null, undefined, 1.0]) {
    it(`rejects version set to ${JSON.stringify(version)}`, () => {
      const configuration = new RepositoryConfiguration(version as string, {});
      assertInvalid(() => configuration.validate(), /version/);
    });
  }

  for (const value of [null, undefined, [], 1, false, 'stale']) {
    it(`rejects pluginConfigs set to ${JSON.stringify(value)}`, () => {
      const configuration = new RepositoryConfiguration(
        '1.0', value as unknown as Record<string, PluginConfiguration>
      );
      assertInvalid(() => configuration.validate(), /pluginConfigs/);
      assert.equal(configuration.getPluginConfiguration('stale'), undefined);
    });
  }

  for (const value of [null, [], 1, false, 'stale']) {
    it(`rejects a schema map set to ${JSON.stringify(value)}`, () => {
      const configuration = new RepositoryConfiguration('1.0', {
        stale: plugin
      });
      assertInvalid(
        () => configuration.validate(
          value as unknown as Record<string, ConfigSchema>
        ),
        /pluginConfigSchemas/
      );
    });
  }

  it('identifies an invalid schema supplied for an enabled plugin', () => {
    const configuration = new RepositoryConfiguration('1.0', { stale: plugin });
    for (const value of [null, {}]) {
      const invalidSchema = value as ConfigSchema;
      assertInvalid(
        () => configuration.validate({ stale: invalidSchema }),
        /stale.*ConfigSchema/
      );
      assertInvalid(
        () => configuration.getPluginConfiguration('stale', invalidSchema),
        /stale.*ConfigSchema/
      );
    }
  });

  const invalidEntries: [unknown, RegExp][] = [
    [null, /stale must be an object/],
    [undefined, /stale must be an object/],
    [[], /stale must be an object/],
    ['true', /stale must be an object/],
    [{ ...plugin, enabled: 'yes' }, /stale.*boolean enabled/],
    [{ ...plugin, dryRun: 1 }, /stale.*boolean dryRun/],
    [{ ...plugin, settings: null }, /stale.*settings object/],
    [{ ...plugin, settings: [] }, /stale.*settings object/],
    [{ ...plugin, enabled: false, settings: [] }, /stale.*settings object/]
  ];
  for (const [entry, message] of invalidEntries) {
    it(`rejects a plugin entry of ${JSON.stringify(entry)}`, () => {
      const configuration = new RepositoryConfiguration('1.0', {
        stale: entry as PluginConfiguration
      });
      assertInvalid(() => configuration.validate(), message);
      assertInvalid(
        () => configuration.getPluginConfiguration('stale'), message
      );
    });
  }

  it('validates and returns an enabled plugin with valid settings', () => {
    const configuration = new RepositoryConfiguration('1.0', { stale: plugin });
    assert.doesNotThrow(() => configuration.validate({ stale: schema }));
    assert.equal(configuration.getPluginConfiguration('stale', schema), plugin);
  });

  it('checks only structure for plugins without a registered schema', () => {
    const other = { ...plugin, settings: { custom: true } };
    const configuration = new RepositoryConfiguration('1.0', { other });
    assert.doesNotThrow(() => configuration.validate({ stale: schema }));
    assert.equal(configuration.getPluginConfiguration('other'), other);
  });

  it('reports a missing required field with the plugin name once', () => {
    const configuration = new RepositoryConfiguration('1.0', {
      stale: { ...plugin, settings: {} }
    });
    const message = /^Plugin stale is missing required field stale_days\.$/;
    assertInvalid(() => configuration.validate({ stale: schema }), message);
    assertInvalid(
      () => configuration.getPluginConfiguration('stale', schema), message
    );
  });

  it('applies the schema to enabled plugins in both methods', () => {
    const configuration = new RepositoryConfiguration('1.0', {
      stale: { ...plugin, settings: { stale_days: 'seven' } }
    });
    const message = /^Plugin stale field stale_days must be of type number/;
    assertInvalid(() => configuration.validate({ stale: schema }), message);
    assertInvalid(
      () => configuration.getPluginConfiguration('stale', schema), message
    );
  });

  it('skips schema checks for disabled plugins in both methods', () => {
    const disabled = { ...plugin, enabled: false, settings: {} };
    const configuration = new RepositoryConfiguration('1.0', {
      stale: disabled
    });
    assert.doesNotThrow(() => configuration.validate({ stale: schema }));
    assert.equal(
      configuration.getPluginConfiguration('stale', schema), disabled
    );
  });
});
