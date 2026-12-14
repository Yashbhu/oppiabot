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
 * @fileoverview Trigger data interface.
 */

/**
 * The event that caused an Oppiabot execution.
 *
 * A webhook entrypoint builds one from the event and action names GitHub sent
 * with the delivery; a scheduled entrypoint builds one from its workflow's
 * identifier. The entrypoint passes it to `CoreEngine.execute` inside an
 * `ExecutionContext`. It is plain data: plugins inspect it in `canHandle()` to
 * decide whether to run, and the Core Engine checks its shape in
 * `ExecutionContext.validate()`.
 */
export interface Trigger {
  /**
   * The event name, without an action: 'pull_request' for a
   * `pull_request.opened` delivery, 'issues' for `issues.assigned`, or
   * 'schedule' for a scheduled run. Pass the name the platform reported;
   * there is nothing to normalize first.
   */
  readonly event: string;
  /**
   * The action name for a GitHub event, such as 'opened' for
   * `pull_request.opened`. For a scheduled run, this is the scheduled
   * workflow's identifier, such as 'stale-sweep'. An absent action means no
   * action was supplied; it is not a wildcard. A plugin that handles every
   * action of an event checks only `context.trigger.event`.
   */
  readonly action?: string;
}
