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
  RepositoryContext,
  RepositoryContextValidationError
} from './repository';

describe('RepositoryContext', () => {
  it('returns the repository identifier', () => {
    const repository = new RepositoryContext('oppia', 'oppiabot', 'develop');
    assert.equal(repository.getFullName(), 'oppia/oppiabot');
  });

  describe('validate', () => {
    it('accepts a repository with all fields populated', () => {
      const repository = new RepositoryContext('oppia', 'oppiabot', 'develop');
      assert.doesNotThrow(() => repository.validate());
    });

    for (const field of ['owner', 'name', 'defaultBranch']) {
      for (const value of ['', '   ', null, undefined, 42]) {
        it(`rejects ${field} set to ${JSON.stringify(value)}`, () => {
          const fields = {
            owner: 'oppia', name: 'oppiabot', defaultBranch: 'develop',
            [field]: value
          };
          const repository = new RepositoryContext(
            fields.owner, fields.name, fields.defaultBranch
          );
          assert.throws(
            () => repository.validate(),
            (err) => (
              err instanceof RepositoryContextValidationError &&
              err.message.includes(field)
            )
          );
        });
      }
    }

    it('identifies all invalid fields in one error', () => {
      const repository = new RepositoryContext('', '   ', '');
      assert.throws(
        () => repository.validate(),
        (err) => (
          err instanceof RepositoryContextValidationError &&
          err.message.includes('nonempty strings') &&
          err.message.includes('owner, name, defaultBranch')
        )
      );
    });
  });
});
