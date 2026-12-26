import { ExecutionContext, UnauthorizedException } from "@nestjs/common";
import { OperatorApiKeyGuard } from "./operator-api-key.guard";

describe("OperatorApiKeyGuard", () => {
  const guard = new OperatorApiKeyGuard({} as never);

  function context(headers: Record<string, string>): ExecutionContext {
    return {
      switchToHttp: () => ({ getRequest: () => ({ headers }) }),
    } as unknown as ExecutionContext;
  }

  it("rejects requests without a bearer credential", async () => {
    await expect(guard.canActivate(context({}))).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it("rejects malformed or undersized bearer credentials before database access", async () => {
    await expect(
      guard.canActivate(context({ authorization: "Bearer too-short" })),
    ).rejects.toThrow(UnauthorizedException);
  });
});
