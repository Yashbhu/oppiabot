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
 * @fileoverview RepositoryContext domain object.
 */

/**
 * Represents repository information required during Oppiabot execution.
 *
 * The caller supplies the owner, repository name, and default branch
 * before repository configuration is loaded.
 */
export class RepositoryContext {
  constructor(
    public readonly owner: string,
    public readonly name: string,
    public readonly defaultBranch: string
  ) {}

  /**
   * Returns the repository identifier.
   *
   * @returns {string} The repository identifier. Example: "owner/name".
   */
  getFullName(): string {
    return `${this.owner}/${this.name}`;
  }

  /**
   * Validates the repository context domain object.
   *
   * @throws {RepositoryContextValidationError} listing every field that
   *   lacks a nonempty string after trimming whitespace.
   */
  validate(): void {
    const invalidFields: string[] = [];
    for (const field of ['owner', 'name', 'defaultBranch'] as const) {
      const value = this[field];
      if (typeof value !== 'string' || value.trim() === '') {
        invalidFields.push(field);
      }
    }
    if (invalidFields.length > 0) {
      throw new RepositoryContextValidationError(
        'The repository context must define nonempty strings for: ' +
        invalidFields.join(', ') + '.'
      );
    }
  }
}

/**
 * Error thrown when a RepositoryContext is invalid.
 */
export class RepositoryContextValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RepositoryContextValidationError';
  }
}
