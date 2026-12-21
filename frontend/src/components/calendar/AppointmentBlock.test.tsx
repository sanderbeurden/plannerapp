import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { AppointmentBlock } from "./AppointmentBlock";
import { baseAppointment } from "@/test/appointment";

describe("AppointmentBlock", () => {
  afterEach(() => {
    cleanup();
  });

  test("renders compact layout when height is small", () => {
    render(
      <AppointmentBlock
        appointment={baseAppointment}
        startHour={8}
        hourHeight={30}
        onClick={() => {}}
      />
    );

    expect(screen.getByText("Haircut")).toBeInTheDocument();
    expect(screen.getByText("10:00 - 11:00")).toBeInTheDocument();
    expect(screen.queryByText("Jane Doe")).not.toBeInTheDocument();
  });

  test("renders details when height is large and handles clicks", () => {
    const onClick = vi.fn();
    render(
      <AppointmentBlock
        appointment={baseAppointment}
        startHour={8}
        hourHeight={90}
        onClick={onClick}
      />
    );

    expect(screen.getByText("Jane Doe")).toBeInTheDocument();
    expect(screen.getByText("10:00 - 11:00")).toBeInTheDocument();
    expect(screen.getByText("1h")).toBeInTheDocument();
    screen.getByText("Haircut").click();
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
