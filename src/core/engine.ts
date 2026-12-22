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
import { OppiabotPlugin } from './plugin';
import { PluginAction, PluginResult } from './plugin';
import { PluginRegistry } from './pluginRegistry';

/**
 * The Core Engine validates the input for a run, asks each registered plugin
 * whether it applies, and runs the selected plugins in registration order.
 * A failure in one plugin leaves the others free to run.
 */
export class CoreEngine {
  constructor(
    private readonly pluginRegistry: PluginRegistry
  ) {}

  /**
   * Executes the plugins applicable to the current execution.
   *
   * Calls canHandle() once per plugin in registration order before
   * running selected plugins in the same order. Reports one result for each
   * selected plugin and each plugin whose canHandle() threw.
   *
   * Failures are isolated per plugin: a plugin that throws does not stop the
   * remaining plugins from running, and does not reject this promise. A
   * failure in canHandle() or execute() produces a result with `success: false`
   * and the original stack trace when available.
   *
   * @param {ExecutionContext} context - Execution context carrying the trigger,
   *   event payload, repository, and repository configuration. Must satisfy
   *   `ExecutionContext.validate()`.
   * @returns {Promise<void>} Resolves after every applicable plugin has run and
   *   the aggregated results have been reported.
   * @throws {ExecutionContextValidationError} if the execution context is
   *   invalid. No plugin is executed in that case.
   */
  async execute(context: ExecutionContext): Promise<void> {
    context.validate();

    const results: PluginResult[] = [];
    const plugins: OppiabotPlugin[] = [];
    for (const plugin of this.pluginRegistry.getAllPlugins()) {
      try {
        if (plugin.canHandle(context)) {
          plugins.push(plugin);
        }
      } catch (err) {
        results.push({
          actions: [],
          success: false,
          message: `Plugin '${plugin.name}' failed in canHandle():\n` +
            describeError(err),
        });
      }
    }
    for (const plugin of plugins) {
      results.push(await this.executePlugin(plugin, context));
    }
    this.reportResults(results, context);
  }

  /**
   * Reports the aggregated results of one execution.
   *
   * Logs the total number of successful and failed results, then writes each
   * failure to the error log.
   *
   * @param {readonly PluginResult[]} results - The results collected for the
   *   execution, including failures during plugin selection.
   * @param {ExecutionContext} context - Repository and event identifiers
   *   included in error logs.
   */
  private reportResults(
      results: readonly PluginResult[], context: ExecutionContext
  ): void {
    const succeeded = results.filter((result) => result.success).length;
    const failed = results.length - succeeded;
    console.log(
      `[CoreEngine] Results for ${results.length} plugin(s): ` +
        `${succeeded} succeeded, ${failed} failed.`
    );
    for (const result of results) {
      if (!result.success) {
        console.error(JSON.stringify({
          severity: 'ERROR',
          repository: context.repository.getFullName(),
          event: context.trigger.event,
          action: context.trigger.action ?? null,
          deliveryId: context.deliveryId ?? null,
          message: result.message,
        }));
      }
    }
  }

  /**
   * Executes a single plugin, converting any thrown error into a failed
   * result.
   *
   * The error's stack trace is kept: it is appended to the returned `message`
   * after the summary line so error logs identify where it was thrown.
   *
   * @param {OppiabotPlugin} plugin - The plugin to execute.
   * @param {ExecutionContext} context - The event, payload and repository for
   *   this run, plus any configuration and webhook delivery ID.
   * @returns {Promise<PluginResult>} The plugin's own result on success, or a
   *   result with `success: false`, an empty `actions` array, and the failure
   *   details in `message` if the plugin throws or returns an invalid result.
   */
  private async executePlugin(
      plugin: OppiabotPlugin,
      context: ExecutionContext
  ): Promise<PluginResult> {
    try {
      const result: unknown = await plugin.execute(context);
      if (
        typeof result !== 'object' || result === null ||
        !('success' in result) || typeof result.success !== 'boolean' ||
        !('message' in result) || typeof result.message !== 'string' ||
        !('actions' in result) || !Array.isArray(result.actions) ||
        !result.actions.every((action: unknown) =>
          Object.values(PluginAction).includes(action as PluginAction))
      ) {
        throw new Error('Plugin returned an invalid PluginResult.');
      }
      return {
        success: result.success,
        message: result.message,
        actions: result.actions,
      };
    } catch (err) {
      return {
        actions: [],
        success: false,
        message: (
          `Plugin '${plugin.name}' failed to execute:\n${describeError(err)}`
        ),
      };
    }
  }
}

/**
 * Returns the error stack when available, or a string describing the error.
 *
 * @param {unknown} error - The value thrown by a plugin.
 * @returns {string} The error detail for reporting.
 */
function describeError(error: unknown): string {
  try {
    const stack = error instanceof Error ? error.stack : undefined;
    return typeof stack === 'string' ? stack : String(error);
  } catch {
    return 'Unable to format the value thrown by the plugin.';
  }
}
