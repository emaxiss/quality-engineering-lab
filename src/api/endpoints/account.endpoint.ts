import type { APIRequestContext, APIResponse } from "@playwright/test";

export type ExportFormat = "json" | "csv";

export class AccountEndpoint {
  constructor(private readonly request: APIRequestContext) {}

  get(): Promise<APIResponse> {
    return this.request.get("/api/v1/account");
  }

  update(changes: { displayName: string | null }): Promise<APIResponse> {
    return this.request.patch("/api/v1/account", { data: changes });
  }

  changePassword(body: { currentPassword: string; newPassword: string }): Promise<APIResponse> {
    return this.request.post("/api/v1/account/password", { data: body });
  }

  delete(body: { confirm: string; password: string }): Promise<APIResponse> {
    return this.request.delete("/api/v1/account", { data: body });
  }

  export(format: ExportFormat): Promise<APIResponse> {
    return this.request.get("/api/v1/account/export", { params: { format } });
  }
}
