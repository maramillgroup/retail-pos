import base from "./playwright.config";
import { devices } from "@playwright/test";
const { defaultBrowserType, ...d } = devices["iPhone 15"];
export default { ...base, projects: [{ name: "iphone", use: { ...d, launchOptions: { executablePath: "/opt/pw-browsers/chromium" } } }] };
