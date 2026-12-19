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

import { OppiabotGitHubClient } from './oppiabot_github_client';
import { RepositoryContext } from '../types/repository';
import { RepositoryConfiguration } from
  '../types/repository_configuration';
import { DeferredExecutionRequest } from './deferredExecution';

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
 * The Core Engine does not read this field; it is handed to each resolved
 * plugin, and the plugin decides which parts of it to use.
 */
export type RuntimeEventPayload = Record<string, unknown>;

/**
 * The input to a single Oppiabot execution.
 *
 * Webhook and scheduled entrypoints supply the event and repository data.
 * Callers must treat this instance and its referenced objects as read-only.
 * Use `withGitHubClient()` to supply a different client in a copy.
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
     * The client plugins use to read and change GitHub state for this run.
     * `undefined` when the entrypoint supplied none; a plugin that performs
     * GitHub operations must handle that case.
     *
     * Plugins use the supplied client so their GitHub operations follow its
     * configured dry-run mode.
     */
    public readonly githubClient?: OppiabotGitHubClient,
    /**
     * The GitHub webhook delivery ID when this run came from a webhook, and
     * `undefined` when it came from a schedule. Use it to correlate a run with
     * the delivery that started it.
     */
    public readonly deliveryId?: string,
    /**
     * The deferral request that produced this run, or `undefined` for a run
     * an entrypoint started directly. The Core Engine sets it on the
     * follow-up execution it schedules for a plugin that requested deferral
     * (see `DeferredExecutionRequest`), which is how the plugin tells an
     * initial run from a follow-up run: on the follow-up it re-fetches the
     * current GitHub state instead of trusting the original delivery payload.
     */
    public readonly deferredRequest?: DeferredExecutionRequest
  ) {}

  /**
   * Returns a copy of this context for the follow-up run that `request`
   * asked for.
   *
   * Every field other than `deferredRequest` is carried over unchanged, so the
   * follow-up run sees the same trigger, payload, repository, configuration,
   * GitHub client, and delivery ID as the run that requested it.
   *
   * @param {DeferredExecutionRequest} request - The request the follow-up run
   *   fulfils.
   * @returns {ExecutionContext} A copy with `deferredRequest` set to `request`.
   */
  withDeferredRequest(request: DeferredExecutionRequest): ExecutionContext {
    return new ExecutionContext(
      this.trigger,
      this.payload,
      this.repository,
      this.configuration,
      this.githubClient,
      this.deliveryId,
      request
    );
  }

  /**
   * Returns a copy of this context with `githubClient` in place of the current
   * client.
   *
   * The Core Engine uses this to give a plugin a client configured for its
   * Dry-Run mode without changing the context supplied by the entrypoint or the
   * context another plugin received. All other fields are carried over
   * unchanged.
   *
   * @param {OppiabotGitHubClient} githubClient - The client for the copy.
   * @returns {ExecutionContext} A copy with the supplied GitHub client.
   */
  withGitHubClient(githubClient: OppiabotGitHubClient): ExecutionContext {
    return new ExecutionContext(
      this.trigger,
      this.payload,
      this.repository,
      this.configuration,
      githubClient,
      this.deliveryId,
      this.deferredRequest
    );
  }

  /**
   * Checks that this execution context can be executed.
   *
   * Requires a trigger with a nonempty string event and, if supplied, a
   * nonempty string action. The repository and any supplied configuration or
   * deferred request must pass their validate() methods. This method does not
   * inspect payload, githubClient, or deliveryId.
   *
   * @throws {ExecutionContextValidationError} if the trigger, repository,
   *   or provided configuration is invalid. The error identifies the
   *   invalid component and includes its validation error message.
   *   Returns without throwing if every check passes.
   */
  validate(): void {
    if (
      this.trigger === undefined ||
      this.trigger === null ||
      typeof this.trigger.event !== 'string' ||
      this.trigger.event === ''
    ) {
      throw new ExecutionContextValidationError(
        'The execution context must define a trigger, and trigger.event ' +
        'must be a nonempty string.'
      );
    }
    if (
      this.trigger.action !== undefined &&
      (typeof this.trigger.action !== 'string' || this.trigger.action === '')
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
    try {
      this.repository.validate();
    } catch (error) {
      const errorMessage = (
        error instanceof Error ? error.message : String(error)
      );
      throw new ExecutionContextValidationError(
        'The execution context contains an invalid repository: ' + errorMessage
      );
    }
    if (this.configuration !== undefined && this.configuration !== null) {
      try {
        this.configuration.validate();
      } catch (error) {
        const errorMessage = (
          error instanceof Error ? error.message : String(error)
        );
        throw new ExecutionContextValidationError(
          'The execution context contains an invalid configuration: ' +
          errorMessage
        );
      }
    }
    if (
      this.deferredRequest !== undefined &&
      this.deferredRequest !== null
    ) {
      try {
        this.deferredRequest.validate();
      } catch (error) {
        const errorMessage = (
          error instanceof Error ? error.message : String(error)
        );
        throw new ExecutionContextValidationError(
          'The execution context contains an invalid deferred execution ' +
          'request: ' + errorMessage
        );
      }
    }
  }
}

/**
 * Error thrown when an ExecutionContext is invalid.
 */
export class ExecutionContextValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExecutionContextValidationError';
  }
}
