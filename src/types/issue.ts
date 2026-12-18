export type IssueCategory = "accident" | "fine" | "home" | "other";

export const ISSUE_CATEGORIES: IssueCategory[] = [
  "accident",
  "fine",
  "home",
  "other",
];

export interface IssueAttachment {
  url: string;
  publicId: string;
  resourceType: "image" | "video";
}

export interface IssueVoiceNote {
  url: string;
  publicId: string;
  /** Seconds */
  duration: number | null;
}

export interface IssueReporter {
  _id: string;
  name?: string;
  shortName?: string | null;
  iqamaId?: string;
  phone?: string | null;
  profilePicture?: { url: string | null } | null;
  role?: string;
}

export interface Issue {
  _id: string;
  reporter: string | IssueReporter;
  supervisor?: string | null;
  category: IssueCategory;
  description: string;
  attachments: IssueAttachment[];
  /** Missing on issues created before voice notes existed. */
  voiceNote?: IssueVoiceNote | null;
  createdAt: string;
  updatedAt: string;
}

/** A photo/video picked on the device, not yet uploaded. */
export interface IssueAttachmentInput {
  uri: string;
  type: "image" | "video";
  mimeType: string;
  fileName?: string | null;
}

/** A voice note recorded on the device, not yet uploaded. */
export interface IssueVoiceNoteInput {
  uri: string;
  /** Seconds */
  duration: number;
}

export interface CreateIssuePayload {
  category: IssueCategory;
  description: string;
  attachments: IssueAttachmentInput[];
  voiceNote?: IssueVoiceNoteInput | null;
}

export interface IssueResponse {
  success: boolean;
  message?: string;
  issue: Issue;
}

export interface MyIssuesResponse {
  success: boolean;
  count: number;
  issues: Issue[];
}

export interface IssuePagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

export interface SupervisorIssuesQuery {
  category?: IssueCategory;
  driverId?: string;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
}

export interface SupervisorIssuesResponse {
  success: boolean;
  issues: Issue[];
  pagination: IssuePagination;
}
