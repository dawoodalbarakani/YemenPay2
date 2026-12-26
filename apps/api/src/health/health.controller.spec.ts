import { ServiceUnavailableException } from "@nestjs/common";
import { HealthController } from "./health.controller";

describe("HealthController", () => {
  it("reports liveness without probing dependencies", () => {
    const controller = new HealthController({ execute: jest.fn() } as never);
    expect(controller.getHealth()).toEqual({
      status: "ok",
      service: "yemenpay-api",
    });
  });

  it("reports readiness when PostgreSQL responds", async () => {
    const db = {
      execute: jest.fn().mockResolvedValue({ rows: [{ "?column?": 1 }] }),
    };
    const controller = new HealthController(db as never);
    await expect(controller.getReadiness()).resolves.toEqual({
      status: "ready",
      service: "yemenpay-api",
      dependencies: { postgres: "ok" },
    });
  });

  it("returns 503 when PostgreSQL is unavailable", async () => {
    const db = {
      execute: jest.fn().mockRejectedValue(new Error("connection refused")),
    };
    const controller = new HealthController(db as never);
    await expect(controller.getReadiness()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});
