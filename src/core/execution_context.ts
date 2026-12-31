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
 * @fileoverview ExecutionContext domain object.
 */

import { RepositoryContext } from '../models/repository';
import { RepositoryConfiguration } from
  '../models/repository_configuration';

/** The event that started a webhook or scheduled execution. */
export interface Trigger {
  /** The event name, such as 'pull_request' or 'schedule'. */
  readonly event: string;
  /**
   * The action, such as 'opened' for a pull request, or the workflow name,
   * such as 'stale-sweep' for a scheduled run. Omit it if neither applies.
   */
  readonly action?: string;
}

/**
 * The raw event data for one execution, as received by the entrypoint.
 *
 * A webhook entrypoint sets this to the GitHub webhook payload for the
 * delivered event, for example the `pull_request` object from a
 * `pull_request.opened` delivery. A scheduled entrypoint sets this to
 * whatever input its scheduled workflow supplies.
 *
 * The Core Engine passes this field to each plugin whose canHandle()
 * returns true. The plugin decides which parts of it to use.
 */
export type RuntimeEventPayload = Record<string, unknown>;

/**
 * The input to a single Oppiabot execution.
 *
 * An entrypoint (a webhook handler or a scheduled workflow) constructs one
 * instance per triggered run and passes it to `CoreEngine.execute()`, which
 * passes the same instance to each plugin whose canHandle() returns true.
 * All fields are readonly,
 * so their properties cannot be reassigned through the typed API. The nested
 * objects they reference are not frozen, so plugins must treat them as
 * read-only and must not mutate them.
 */
export class ExecutionContext {
  constructor(
    /**
     * The event that caused this run. The entrypoint builds it from the
     * webhook's event and action names, or from the scheduled workflow's
     * names. Plugins inspect it in canHandle() to decide whether they apply.
     */
    public readonly trigger: Trigger,
    /**
     * Raw event data for this run, as described by `RuntimeEventPayload`.
     * Read by plugins, not by the Core Engine.
     */
    public readonly payload: RuntimeEventPayload,
    /**
     * The repository this run is about, providing the owner, name, and
     * default branch plugins operate on.
     */
    public readonly repository: RepositoryContext,
    /**
     * The repository's Oppiabot configuration. `undefined` when no
     * configuration has been loaded for this execution; plugins must handle
     * that case.
     */
    public readonly configuration?: RepositoryConfiguration,
    /**
     * The GitHub webhook delivery ID when this run came from a webhook, and
     * `undefined` when it came from a schedule. Use it to correlate a run with
     * the delivery that started it.
     */
    public readonly deliveryId?: string
  ) {}

  /**
   * Validates the trigger and repository. The event and any supplied action
   * must be nonempty strings. If a configuration is supplied, this checks
   * only its structure (version, plugin entries, enabled and dryRun flags,
   * and settings objects). Plugin-specific ConfigSchema rules apply when
   * schemas are passed to RepositoryConfiguration.validate().
   * Payload and deliveryId are not inspected.
   *
   * @throws {ExecutionContextValidationError} if the trigger, repository,
   *   or supplied configuration is invalid.
   */
  validate(): void {
    if (
      this.trigger === undefined ||
      this.trigger === null ||
      typeof this.trigger.event !== 'string' ||
      this.trigger.event.trim() === ''
    ) {
      throw new ExecutionContextValidationError(
        'The execution context must define a trigger, and trigger.event ' +
        'must be a nonempty string.'
      );
    }
    if (
      this.trigger.action !== undefined &&
      (typeof this.trigger.action !== 'string' ||
        this.trigger.action.trim() === '')
    ) {
      throw new ExecutionContextValidationError(
        'The execution context trigger.action must be a nonempty string ' +
        'when provided.'
      );
    }
    if (this.repository === undefined || this.repository === null) {
      throw new ExecutionContextValidationError(
        'The execution context must define repository.'
      );
    }
    this.validateComponent('repository', this.repository);
    if (this.configuration === null) {
      throw new ExecutionContextValidationError(
        'The execution context configuration cannot be null.'
      );
    }
    if (this.configuration !== undefined) {
      this.validateComponent('configuration', this.configuration);
    }
  }

  /**
   * Identifies the failing component and preserves its validation error.
   */
  private validateComponent(
      name: 'repository' | 'configuration',
      component: RepositoryContext | RepositoryConfiguration
  ): void {
    try {
      component.validate();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new ExecutionContextValidationError(
        `The execution context contains an invalid ${name}: ${message}`,
        { cause: error }
      );
    }
  }
}

/**
 * Error thrown when an ExecutionContext is invalid.
 */
export class ExecutionContextValidationError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'ExecutionContextValidationError';
  }
}
