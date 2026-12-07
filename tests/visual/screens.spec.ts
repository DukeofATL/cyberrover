import { expect, test } from "@playwright/test";

async function ready(page: import("@playwright/test").Page) {
  await page.goto("/");
  await page.evaluate(() => document.fonts.ready);
}

test("mission dark", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("cyberrover-night-v1", "off"));
  await ready(page);
  await expect(page).toHaveScreenshot("mission-dark.png");
});

test("today thursday dark", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("cyberrover-night-v1", "off"));
  await ready(page);
  await page.getByTestId("day-THU").click();
  await expect(page.getByRole("heading", { name: "Thursday" })).toBeVisible();
  await expect(page).toHaveScreenshot("today-thu-dark.png");
});

test("decide thursday dark", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("cyberrover-night-v1", "off"));
  await ready(page);
  await page.getByRole("tab", { name: "Decide" }).click();
  await page.getByRole("button", { name: "Thu", exact: true }).click();
  await expect(page.getByText("decide by 2:30 PM at Florence")).toBeVisible();
  await expect(page).toHaveScreenshot("decide-thu-dark.png");
});

test("friday no-go dark", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("cyberrover-night-v1", "off"));
  await ready(page);
  await page.getByRole("tab", { name: "Decide" }).click();
  await page.getByRole("button", { name: "Thu", exact: true }).click();
  await page.getByTestId("option-A").click();
  await page.getByRole("tab", { name: "Mission" }).click();
  await page.getByTestId("day-FRI").click();
  await expect(page.getByText("NO-GO", { exact: true })).toBeVisible();
  await expect(page).toHaveScreenshot("friday-nogo-dark.png");
});

test("mission night drive", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("cyberrover-night-v1", "on"));
  await ready(page);
  await expect(page.locator("html")).toHaveAttribute("data-night", "on");
  await expect(page).toHaveScreenshot("mission-night.png");
});

test("today thursday night drive", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("cyberrover-night-v1", "on"));
  await ready(page);
  await page.getByTestId("day-THU").click();
  await expect(page).toHaveScreenshot("today-thu-night.png");
});

test("decide thursday night drive", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("cyberrover-night-v1", "on"));
  await ready(page);
  await page.getByRole("tab", { name: "Decide" }).click();
  await page.getByRole("button", { name: "Thu", exact: true }).click();
  await expect(page).toHaveScreenshot("decide-thu-night.png");
});

test("friday no-go night drive", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("cyberrover-night-v1", "on"));
  await ready(page);
  await page.getByRole("tab", { name: "Decide" }).click();
  await page.getByRole("button", { name: "Thu", exact: true }).click();
  await page.getByTestId("option-A").click();
  await page.getByRole("tab", { name: "Mission" }).click();
  await page.getByTestId("day-FRI").click();
  await expect(page).toHaveScreenshot("friday-nogo-night.png");
});
