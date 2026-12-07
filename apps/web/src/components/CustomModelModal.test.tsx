import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CustomModelModal } from "./CustomModelModal.js";

describe("CustomModelModal", () => {
  it("validates required fields and submits parsed custom model specs", async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();

    render(
      <CustomModelModal
        isOpen={true}
        onClose={onClose}
        onSubmit={onSubmit}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Create Model/i }));
    expect(screen.getByText(/Model name and creator are required/i)).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/Model Name/i), {
      target: { value: "My Internal LLM" },
    });
    fireEvent.change(screen.getByLabelText(/Creator/i), {
      target: { value: "Internal AI" },
    });
    fireEvent.change(screen.getByLabelText(/Variant/i), {
      target: { value: "high" },
    });
    fireEvent.click(screen.getByLabelText(/Open weights/i));
    fireEvent.change(screen.getByLabelText(/Context Length/i), {
      target: { value: "128000" },
    });
    fireEvent.change(screen.getByLabelText(/Input Price/i), {
      target: { value: "1.25" },
    });
    fireEvent.change(screen.getByLabelText(/Output Price/i), {
      target: { value: "5.5" },
    });

    fireEvent.click(screen.getByRole("button", { name: /Create Model/i }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith({
        name: "My Internal LLM",
        creator: "Internal AI",
        variant: "high",
        isOpenWeights: true,
        specs: {
          contextLength: 128000,
          inputPricePer1M: 1.25,
          outputPricePer1M: 5.5,
        },
      });
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
