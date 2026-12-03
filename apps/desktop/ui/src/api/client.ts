// Клиент API сервера учёта. Типы — из crates/contracts (ts-rs), не пишутся вручную (ТЗ 3.2).
import type { ApiError } from "./generated/ApiError";
import type { LockScreenUser } from "./generated/LockScreenUser";
import type { LoginResponse } from "./generated/LoginResponse";
import type { Me } from "./generated/Me";
import type { RegisterDeviceRequest } from "./generated/RegisterDeviceRequest";
import type { RegisterDeviceResponse } from "./generated/RegisterDeviceResponse";
import type { RoleSummary } from "./generated/RoleSummary";

export type { LockScreenUser, LoginResponse, Me, RoleSummary };

export const API_BASE = (import.meta.env.VITE_API_BASE ?? "https://44-211-75-202.sslip.io").replace(/\/$/, "");

/** Ошибка запроса: код сервера или `offline`, если сервер недоступен. */
export class RequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
  get offline() {
    return this.code === "offline";
  }
}

type Auth = { device?: string; session?: string };

async function request<T>(method: "GET" | "POST", path: string, auth: Auth, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (auth.device) headers["x-device-token"] = auth.device;
  if (auth.session) headers["authorization"] = `Bearer ${auth.session}`;
  let resp: Response;
  try {
    resp = await fetch(`${API_BASE}/api/v1${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new RequestError(0, "offline", "Нет связи с сервером. Проверьте интернет и повторите");
  }
  if (resp.status === 204) return undefined as T;
  const text = await resp.text();
  const data: unknown = text ? JSON.parse(text) : null;
  if (!resp.ok) {
    const e = (data ?? {}) as Partial<ApiError>;
    throw new RequestError(resp.status, e.code ?? "error", e.message ?? `Ошибка сервера (${resp.status})`);
  }
  return data as T;
}

export const api = {
  registerDevice: (req: RegisterDeviceRequest) => request<RegisterDeviceResponse>("POST", "/auth/devices/register", {}, req),
  lockScreenUsers: (device: string) => request<LockScreenUser[]>("GET", "/auth/lock-screen/users", { device }),
  loginPin: (device: string, userId: string, pin: string) =>
    request<LoginResponse>("POST", "/auth/login/pin", { device }, { user_id: userId, pin }),
  loginBadge: (device: string, code: string) => request<LoginResponse>("POST", "/auth/login/badge", { device }, { code }),
  me: (session: string) => request<Me>("GET", "/auth/me", { session }),
  changePin: (session: string, currentPin: string, newPin: string) =>
    request<undefined>("POST", "/auth/pin/change", { session }, { current_pin: currentPin, new_pin: newPin }),
  roles: (session: string) => request<RoleSummary[]>("GET", "/auth/roles", { session }),
  renameRole: (session: string, roleId: string, name: string) =>
    request<undefined>("POST", `/auth/roles/${roleId}/name`, { session }, { name }),
};
