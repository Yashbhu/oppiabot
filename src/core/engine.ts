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
 * @fileoverview Oppiabot Core Engine.
 */

import { ExecutionContext } from './execution_context';
import { OppiabotPlugin, PluginAction } from './plugin';
import { PluginResult } from './plugin';
import { PluginRegistry } from './pluginRegistry';
import {
  DeferredExecutionRequest,
  DeferredExecutionScheduler,
  TimeoutDeferredExecutionScheduler
} from './deferredExecution';

/**
 * The Oppiabot Core Engine runs the plugins that apply to one execution.
 *
 * A webhook handler or a scheduled workflow builds an `ExecutionContext` and
 * passes it to `execute()`. The engine validates the context, asks the plugin
 * registry for the plugins enabled by the repository configuration, calls each
 * one's `canHandle()` once to select the applicable plugins, executes those
 * plugins in registration order, and reports their results. The engine
 * coordinates selection and execution; it does not return a result summary to
 * its caller.
 *
 * Webhook and scheduled executions follow the same code path. Their triggers
 * and payloads reflect the event or scheduled workflow that started each
 * execution. If a plugin's `canHandle()` throws, the failure is isolated and
 * reported separately from execution; other plugins are still selected and
 * run. If a plugin throws while executing, the engine records a failed result
 * for that plugin and continues with the other applicable plugins. A plugin
 * that needs to re-evaluate repository state after a delay requests deferral
 * instead of waiting; the engine schedules the follow-up run and does not hold
 * the current execution open.
 *
 * When the execution context carries a GitHub client, the engine gives each
 * plugin a client configured from that plugin's `dry_run` configuration.
 * Dry-Run plugins therefore reach GitHub for reads but record, rather than
 * perform, their intended mutations.
 */
export class CoreEngine {
  constructor(
    private readonly pluginRegistry: PluginRegistry,
    /**
     * Runs the follow-up executions that deferred plugins request. Defaults
     * to an in-process timer; runtimes whose process may be reclaimed before
     * a delay elapses pass their own scheduler.
     */
    private readonly deferredScheduler: DeferredExecutionScheduler =
      new TimeoutDeferredExecutionScheduler()
  ) {}

  /**
   * Executes the plugins applicable to the current execution.
   *
   * Validation and configuration resolution happen first: an invalid context
   * or an enabled plugin whose settings fail its schema rejects before any
   * plugin is selected or run. The enabled plugins are then asked `canHandle()`
   * exactly once each, in registration order; only those returning `true` are
   * executed. A plugin returning `false` produces no result.
   *
   * Failures are isolated per plugin in both phases. A throwing `canHandle()`
   * is attributed to the plugin and the applicability phase, reported
   * separately from execution, and does not prevent other plugins from being
   * selected or executed. A plugin that throws while executing, or resolves to
   * a value that is not a `PluginResult`, does not stop the remaining plugins
   * and does not reject this promise; its failure is reported with
   * `success: false` and the original error's stack trace is preserved.
   *
   * @param {ExecutionContext} context - Execution context carrying the trigger,
   *   event payload, repository, and repository configuration. Must satisfy
   *   `ExecutionContext.validate()`.
   * @returns {Promise<void>} Resolves after every selected plugin has run and
   *   the aggregated results have been reported. A plugin that requests
   *   deferral is scheduled for a follow-up run through the scheduler; this
   *   method does not await that run.
   * @throws {ExecutionContextValidationError} if the execution context is
   *   invalid. No plugin is selected or executed in that case.
   * @throws {PluginResolutionError} if an enabled plugin's configuration
   *   cannot be resolved. No plugin is selected or executed in that case.
   */
  async execute(context: ExecutionContext): Promise<void> {
    context.validate();

    // Configuration is validated before any applicability check is made.
    const enabledPlugins = this.pluginRegistry.resolvePlugins(context);
    const applicablePlugins: OppiabotPlugin[] = [];
    const applicabilityFailures: ApplicabilityFailure[] = [];
    for (const plugin of enabledPlugins) {
      let applicable: boolean;
      try {
        applicable = plugin.canHandle(context);
      } catch (err) {
        applicabilityFailures.push({
          plugin: plugin,
          reason: describeError(err)
        });
        continue;
      }
      if (applicable) {
        applicablePlugins.push(plugin);
      }
    }

    const results: PluginResult[] = [];
    for (const plugin of applicablePlugins) {
      const result = await this.executePlugin(plugin, context);
      results.push(
        await this.scheduleDeferredExecution(plugin, context, result)
      );
    }
    this.reportResults(applicablePlugins, results, applicabilityFailures);
  }

  /**
   * Builds the context a plugin receives.
   *
   * When the context carries a GitHub client, the returned context carries a
   * client for the same repository whose Dry-Run mode combines the plugin's
   * `dry_run` configuration with the mode of the client the entrypoint
   * supplied. A client that is already in Dry-Run mode takes precedence, so a
   * maintainer can run an entire execution in Dry-Run mode regardless of the
   * per-plugin configuration.
   *
   * Each Dry-Run plugin receives its own client so that the mutations it
   * records are attributed to that plugin alone. Live plugins share the client
   * supplied by the entrypoint and record nothing.
   *
   * @param {OppiabotPlugin} plugin - The plugin that will receive the context.
   * @param {ExecutionContext} context - The context of the execution.
   * @returns {ExecutionContext} The original context when it carries no GitHub
   *   client or runs live, otherwise a copy with a Dry-Run client.
   * @throws {ConfigurationValidationError} if the plugin's configuration no
   *   longer satisfies its schema.
   */
  private contextForPlugin(
    plugin: OppiabotPlugin,
    context: ExecutionContext
  ): ExecutionContext {
    const githubClient = context.githubClient;
    const configuration = context.configuration;
    if (githubClient === undefined || configuration === undefined) {
      return context;
    }
    const pluginConfiguration = configuration.getPluginConfiguration(
      plugin.name,
      {[plugin.name]: plugin.configSchema}
    );
    const dryRun = githubClient.isDryRun() || pluginConfiguration.dry_run;
    if (!dryRun) {
      return context;
    }
    return context.withGitHubClient(githubClient.asDryRun());
  }

  /**
   * Reports the aggregated results of one execution.
   *
   * The engine reports results by logging them: a one-line summary of how many
   * plugins ran and how many succeeded, a count of applicability failures, one
   * line per applicability failure, and one line per failed execution. An
   * applicability failure is never counted as a plugin that ran; the two
   * phases are reported separately so a predicate failure cannot be confused
   * with a plugin whose `execute()` actually ran. Each failure line names the
   * plugin, so a failure is always attributable even when the plugin supplied
   * only its own `message`.
   *
   * @param {readonly OppiabotPlugin[]} plugins - The plugins that were run, in
   *   the same order as `results`.
   * @param {readonly PluginResult[]} results - The result of each plugin, one
   *   per entry of `plugins`.
   * @param {readonly ApplicabilityFailure[]} [applicabilityFailures] - Plugins
   *   whose `canHandle()` threw; none of them was executed.
   */
  private reportResults(
    plugins: readonly OppiabotPlugin[],
    results: readonly PluginResult[],
    applicabilityFailures: readonly ApplicabilityFailure[] = []
  ): void {
    const succeeded = results.filter((result) => result.success).length;
    const failed = results.length - succeeded;
    console.log(
      `[CoreEngine] Executed ${results.length} plugin(s): ` +
        `${succeeded} succeeded, ${failed} failed.`
    );
    if (applicabilityFailures.length > 0) {
      console.log(
        `[CoreEngine] ${applicabilityFailures.length} applicability check(s) ` +
        'failed; those plugins were not executed.'
      );
      for (const failure of applicabilityFailures) {
        console.log(
          `[CoreEngine] Applicability check failed for plugin ` +
          `'${failure.plugin.name}': ${failure.reason}`
        );
      }
    }
    for (let index = 0; index < results.length; index++) {
      const result = results[index];
      if (!result.success) {
        console.log(
          `[CoreEngine] Plugin '${plugins[index].name}' failed: ` +
            `${result.message}`
        );
      }
    }
  }

  /**
   * Executes a single plugin, converting any thrown error or invalid return
   * value into a failed result.
   *
   * When a plugin throws an error, its stack trace is included in the returned
   * `message` when available, so the failure can be traced back to where it
   * originated.
   *
   * @param {OppiabotPlugin} plugin - The plugin to execute.
   * @param {ExecutionContext} context - The execution context. The plugin
   *   receives a copy whose GitHub client is configured for its Dry-Run mode.
   * @returns {Promise<PluginResult>} The plugin's own result on success, or a
   *   result with `success: false`, an empty `actions` array, and the failure
   *   details in `message` if it throws or returns an invalid result. Never
   *   rejects.
   */
  private async executePlugin(
    plugin: OppiabotPlugin,
    context: ExecutionContext
  ): Promise<PluginResult> {
    try {
      const result = await plugin.execute(this.contextForPlugin(
        plugin,
        context
      ));
      if (!isPluginResult(result)) {
        return this.failureResult(
          'it returned a value that is not a PluginResult.'
        );
      }
      return result;
    } catch (err) {
      return this.failureResult(describeError(err));
    }
  }

  /**
   * Hands a plugin's deferral request to the scheduler, or passes the result
   * through when the plugin did not request one.
   *
   * A deferral request that fails validation, or that the scheduler refuses,
   * becomes a failed result attributed to the plugin. The failure is
   * isolated: it appears in the aggregated report and does not stop the
   * execution or the other plugins.
   *
   * @param {OppiabotPlugin} plugin - The plugin that produced `result`.
   * @param {ExecutionContext} context - The context of the run that produced
   *   `result`; the follow-up run receives a copy of it.
   * @param {PluginResult} result - The plugin's result, which may carry a
   *   deferral request.
   * @returns {Promise<PluginResult>} The result to aggregate: `result`
   *   unchanged when no deferral was requested, otherwise a failed result
   *   describing the invalid request or the scheduling failure.
   */
  private async scheduleDeferredExecution(
    plugin: OppiabotPlugin,
    context: ExecutionContext,
    result: PluginResult
  ): Promise<PluginResult> {
    const request = result.deferred;
    if (request === undefined) {
      return result;
    }
    try {
      request.validate();
    } catch (err) {
      return this.failureResult(
        'it returned an invalid deferred execution request: ' +
          (err instanceof Error ? err.message : String(err)),
        result.actions
      );
    }
    try {
      await this.deferredScheduler.schedule(request, () =>
        this.runDeferred(plugin, context, request)
      );
    } catch (err) {
      return this.failureResult(
        'its deferred execution could not be scheduled: ' + describeError(err),
        result.actions
      );
    }
    console.log(
      `[CoreEngine] Plugin '${plugin.name}' deferred for ` +
        `${request.delayMs}ms.`
    );
    return result;
  }

  /**
   * Runs one plugin's follow-up execution after its deferral delay elapsed.
   *
   * The plugin receives a copy of the original context with the request that
   * produced this run attached (see `ExecutionContext.deferredRequest`), so
   * it can re-fetch the current GitHub state instead of trusting the payload
   * of the original delivery. This is a targeted continuation: the requesting
   * plugin is invoked directly without resolving plugins or calling
   * `canHandle()` again. A plugin that defers again is scheduled once more, the
   * same way as in the original run.
   *
   * @param {OppiabotPlugin} plugin - The plugin that requested deferral.
   * @param {ExecutionContext} context - The context of the run that requested
   *   deferral.
   * @param {DeferredExecutionRequest} request - The validated request.
   * @returns {Promise<void>} Resolves after the follow-up run has been
   *   executed and reported. Never rejects: a failed follow-up run is
   *   reported like any other isolated plugin failure.
   */
  private async runDeferred(
    plugin: OppiabotPlugin,
    context: ExecutionContext,
    request: DeferredExecutionRequest
  ): Promise<void> {
    console.log(
      `[CoreEngine] Running the deferred execution of plugin '${plugin.name}'.`
    );
    const deferredContext = context.withDeferredRequest(request);
    const result = await this.executePlugin(plugin, deferredContext);
    const finalResult = await this.scheduleDeferredExecution(
      plugin,
      deferredContext,
      result
    );
    this.reportResults([plugin], [finalResult]);
  }

  /**
   * Builds a failed result carrying `reason` as its message.
   *
   * The plugin's name is not included here. `reportResults` attaches it when it
   * logs the failure, so engine-detected and self-reported failures are
   * attributed in the same way.
   *
   * @param {string} reason - Why the plugin failed; a stack trace for a thrown
   *   error, or a description of an invalid return value.
   * @param {PluginAction[]} [actions] - The operations the plugin performed
   *   before failing, so they are not lost from the report; none by default.
   * @returns {PluginResult} A result with `success: false`.
   */
  private failureResult(
    reason: string,
    actions: PluginAction[] = []
  ): PluginResult {
    return {
      actions: actions,
      success: false,
      message: reason,
    };
  }
}

/**
 * A plugin whose applicability check threw during resolution.
 *
 * It is reported separately from execution results: this plugin never ran, so
 * it must not appear in the count of plugins that executed.
 */
interface ApplicabilityFailure {
  /** The plugin whose `canHandle()` threw. */
  plugin: OppiabotPlugin;
  /** Description of the thrown value. */
  reason: string;
}

/**
 * Returns whether `result` satisfies the PluginResult shape.
 *
 * A plugin's `execute` is typed to return a `PluginResult`, but at runtime it
 * may resolve to something else, such as `undefined`. The engine treats such a
 * value as an isolated plugin failure rather than aggregating it.
 *
 * @param {unknown} result - The value a plugin resolved to.
 * @returns {boolean} Whether `result` is a PluginResult.
 */
function isPluginResult(result: unknown): result is PluginResult {
  if (typeof result !== 'object' || result === null) {
    return false;
  }
  const candidate = result as Partial<PluginResult>;
  return (
    Array.isArray(candidate.actions) &&
    typeof candidate.message === 'string' &&
    typeof candidate.success === 'boolean'
  );
}

/**
 * Describes a thrown value for a failed result message.
 *
 * An `Error` is described by its stack trace, or by its string form when it has
 * no stack. A thrown string is used as-is. Any other value, such as a plain
 * object, is serialized with `JSON.stringify` so its contents are not lost; if
 * serialization is impossible or yields nothing, the value's string form is
 * used instead.
 *
 * @param {unknown} thrown - The value a plugin threw.
 * @returns {string} A description of the thrown value.
 */
function describeError(thrown: unknown): string {
  if (thrown instanceof Error) {
    return thrown.stack ?? String(thrown);
  }
  if (typeof thrown === 'string') {
    return thrown;
  }
  try {
    const serialized = JSON.stringify(thrown);
    if (serialized !== undefined) {
      return serialized;
    }
  } catch {
    // Not serializable (for example, a circular reference); use String below.
  }
  return String(thrown);
}
