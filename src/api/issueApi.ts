import type {
  CreateIssuePayload,
  IssueResponse,
  MyIssuesResponse,
  SupervisorIssuesQuery,
  SupervisorIssuesResponse,
} from "../types/issue";

import { api } from "./client";

// Videos can be large: allow more time than the default 30s.
const UPLOAD_TIMEOUT_MS = 5 * 60 * 1000;

function getFileName(uri: string, fallback: string) {
  const name = uri.split("?")[0].split("/").pop();

  return name && name.includes(".") ? name : fallback;
}

export async function createIssue(params: CreateIssuePayload) {
  const formData = new FormData();

  formData.append("category", params.category);
  formData.append("description", params.description.trim());

  params.attachments.forEach((attachment, index) => {
    const fallbackName =
      attachment.type === "video"
        ? `issue-${index + 1}.mp4`
        : `issue-${index + 1}.jpg`;

    formData.append("attachments", {
      uri: attachment.uri,
      name: attachment.fileName || getFileName(attachment.uri, fallbackName),
      type: attachment.mimeType,
    } as any);
  });

  if (params.voiceNote) {
    formData.append("voiceNote", {
      uri: params.voiceNote.uri,
      name: "voice-note.m4a",
      type: "audio/mp4",
    } as any);
  }

  const response = await api.post<IssueResponse>("/issues", formData, {
    headers: {
      "Content-Type": "multipart/form-data",
    },
    timeout: UPLOAD_TIMEOUT_MS,
  });
  return response.data;
}

export async function getMyIssues(limit = 20) {
  const response = await api.get<MyIssuesResponse>("/issues/my", {
    params: { limit },
  });
  return response.data;
}

export async function getSupervisorIssues(query: SupervisorIssuesQuery = {}) {
  const response = await api.get<SupervisorIssuesResponse>(
    "/issues/supervisor",
    { params: query },
  );
  return response.data;
}
