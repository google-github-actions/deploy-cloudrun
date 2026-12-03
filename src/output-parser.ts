/*
 * Copyright 2022 Google LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { DeployCloudRunOutputs } from './main';
import { run_v1 } from 'googleapis';
import { errorMessage, presence } from '@google-github-actions/actions-utils';

/**
 * ParseInputs are the input values from GitHub actions used for parsing logic
 */
export interface ParseInputs {
  [key: string]: string | boolean;
}

/**
 * UpdateTrafficTag is a tag attached to a traffic target
 */
interface UpdateTrafficTag {
  inSpec?: boolean;
  inStatus?: boolean;
  tag?: string;
  url?: string;
}

/**
 * UpdateTrafficItem is the response type for the gcloud run services update-traffic command
 */
interface UpdateTrafficItem {
  displayPercent?: string;
  displayRevisionId?: string;
  displayTags?: string;
  key?: string;
  latestRevision?: boolean;
  revisionName?: string;
  serviceUrl?: string;
  specPercent?: string;
  specTags?: string;
  statusPercent?: string;
  statusTags?: string;
  tags?: UpdateTrafficTag[];
  urls?: string[];
}

/**
 * UpdateTrafficInputs are the traffic inputs the update-traffic command was
 * called with
 */
export interface UpdateTrafficInputs {
  revisionTraffic?: string;
  tagTraffic?: string;
}

/**
 * parseUpdateTrafficResponse parses the gcloud command response for update-traffic
 * into a common DeployCloudRunOutputs object
 *
 * @param stdout
 * @param inputs Action inputs used in parsing logic
 * @returns DeployCloudRunOutputs
 */
export function parseUpdateTrafficResponse(
  stdout: string | undefined,
  inputs?: UpdateTrafficInputs,
): DeployCloudRunOutputs {
  try {
    stdout = presence(stdout);
    if (!stdout || stdout === '{}' || stdout === '[]') {
      return {};
    }

    const outputJSON: UpdateTrafficItem[] = JSON.parse(stdout);

    // Prefer the url of the traffic target that was requested. gcloud lists
    // every target of the service, not just the one this command changed, so
    // picking an arbitrary entry can return a url that belongs to some
    // unrelated revision.
    let url = targetUrl(outputJSON, inputs);

    if (!url) {
      // Default to service url
      const responseItem = outputJSON[0];
      url = responseItem?.serviceUrl;

      // Maintain current logic to use first tag URL if present
      for (const item of outputJSON) {
        if (item?.urls?.length) {
          url = item.urls[0];
          break;
        }
      }
    }

    const outputs: DeployCloudRunOutputs = { url: url };

    return outputs;
  } catch (err) {
    const msg = errorMessage(err);
    throw new Error(`failed to parse update traffic response: ${msg}, stdout: ${stdout}`);
  }
}

/**
 * targetUrl returns the url for the traffic target requested by the given
 * inputs, or undefined if there is nothing to match against.
 */
function targetUrl(items: UpdateTrafficItem[], inputs?: UpdateTrafficInputs): string | undefined {
  for (const tag of assignmentKeys(inputs?.tagTraffic)) {
    const item = items.find((i) => tagNames(i).includes(tag));
    if (item) {
      // The tag was requested explicitly, so its url is the interesting one.
      const tagInfo = (item.tags || []).find((t) => t?.tag === tag);
      return tagInfo?.url || item.urls?.[0] || item.serviceUrl;
    }
  }

  for (const revision of assignmentKeys(inputs?.revisionTraffic)) {
    const item = items.find((i) => matchesRevision(i, revision));
    if (item) {
      return item.serviceUrl || item.urls?.[0];
    }
  }

  return undefined;
}

/**
 * assignmentKeys returns the keys of a gcloud assignment list such as
 * "LATEST=100,my-revision=10".
 */
function assignmentKeys(value: string | undefined): string[] {
  return (value || '')
    .split(',')
    .map((v) => v.split('=')[0].trim())
    .filter((v) => v !== '');
}

/**
 * tagNames returns the tag names attached to a traffic target. gcloud reports
 * them both as a list of objects and as a comma separated string.
 */
function tagNames(item: UpdateTrafficItem): string[] {
  const names = (item?.tags || []).map((t) => t?.tag).filter((t): t is string => !!t);

  for (const raw of [item?.specTags, item?.statusTags, item?.displayTags]) {
    for (const part of (raw || '').split(',')) {
      const name = part.trim();
      if (name && name !== '-' && !names.includes(name)) {
        names.push(name);
      }
    }
  }

  return names;
}

/**
 * matchesRevision returns true if the traffic target is the given revision.
 */
function matchesRevision(item: UpdateTrafficItem, revision: string): boolean {
  if (revision.toUpperCase() === 'LATEST') {
    return item?.latestRevision === true;
  }
  return item?.key === revision || item?.revisionName === revision;
}

/**
 * parseDeployResponse parses the gcloud command response for gcloud run deploy/replace
 * into a common DeployCloudRunOutputs object
 *
 * @param stdout Standard output from gcloud command
 * @param inputs Action inputs used in parsing logic
 * @returns DeployCloudRunOutputs
 */
export function parseDeployResponse(
  stdout: string | undefined,
  inputs: ParseInputs | undefined,
): DeployCloudRunOutputs {
  try {
    stdout = presence(stdout);
    if (!stdout || stdout === '{}' || stdout === '[]') {
      return {};
    }

    const outputJSON: run_v1.Schema$Service = JSON.parse(stdout);

    // Set outputs
    const outputs: DeployCloudRunOutputs = {
      url: outputJSON?.status?.url,
    };

    // Maintain current logic to use tag url if provided
    if (inputs?.tag) {
      const tagInfo = outputJSON?.status?.traffic?.find((t) => t.tag === inputs.tag);
      if (tagInfo) {
        outputs.url = tagInfo.url;
      }
    }

    return outputs;
  } catch (err) {
    const msg = errorMessage(err);
    throw new Error(
      `failed to parse deploy response: ${msg}, stdout: ${stdout}, inputs: ${JSON.stringify(
        inputs,
      )}`,
    );
  }
}
