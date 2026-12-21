import { afterEach, expect, test, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SettingsProvider } from "@/lib/settings";
import { I18nProvider } from "@/lib/i18n";
import { AppointmentPopover } from "./AppointmentPopover";
import { baseAppointment } from "@/test/appointment";

afterEach(cleanup);

test("the details dialog focuses its close button and supports Escape", async () => {
  const onClose = vi.fn();
  const user = userEvent.setup();
  render(
    <SettingsProvider>
      <I18nProvider>
        <AppointmentPopover appointment={baseAppointment} onClose={onClose}
          onEdit={vi.fn()} onDelete={vi.fn()} onStatusChange={vi.fn()} />
      </I18nProvider>
    </SettingsProvider>
  );

  expect(screen.getByRole("dialog", { name: "Haircut" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();
  await user.keyboard("{Escape}");
  expect(onClose).toHaveBeenCalledOnce();
});
