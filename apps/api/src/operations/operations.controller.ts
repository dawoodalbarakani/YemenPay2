import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { OperatorApiKeyGuard, OperatorRequest } from "./operator-api-key.guard";
import { OperationsService } from "./operations.service";
import { ReviewReconciliationItemDto } from "./dto/review-reconciliation-item.dto";
import { CreateCaseNoteDto } from "./dto/create-case-note.dto";

@Controller("ops")
@UseGuards(OperatorApiKeyGuard)
export class OperationsController {
  constructor(private readonly operations: OperationsService) {}

  private authorize(request: OperatorRequest, scope: string) {
    if (!request.operator.scopes.includes(scope))
      throw new ForbiddenException(`Operator key lacks ${scope} scope`);
  }

  @Get("payments/unresolved")
  unresolved(
    @Req() req: OperatorRequest,
    @Query("limit", new ParseIntPipe({ optional: true })) limit?: number,
  ) {
    this.authorize(req, "payments:review");
    return this.operations.listUnresolvedPayments(limit ?? 50);
  }

  @Get("outbox/dead-letters")
  deadLetters(
    @Req() req: OperatorRequest,
    @Query("limit", new ParseIntPipe({ optional: true })) limit?: number,
  ) {
    this.authorize(req, "outbox:read");
    return this.operations.listDeadLetters(limit ?? 50);
  }

  @Get("webhooks/dead-letters")
  deadWebhookDeliveries(
    @Req() req: OperatorRequest,
    @Query("limit", new ParseIntPipe({ optional: true })) limit?: number,
  ) {
    this.authorize(req, "webhooks:read");
    return this.operations.listDeadWebhookDeliveries(limit ?? 50);
  }

  @Get("reconciliation/batches")
  batches(
    @Req() req: OperatorRequest,
    @Query("limit", new ParseIntPipe({ optional: true })) limit?: number,
  ) {
    this.authorize(req, "reconciliation:read");
    return this.operations.listReconciliationBatches(limit ?? 50);
  }

  @Get("reconciliation/batches/:id")
  batch(@Req() req: OperatorRequest, @Param("id") id: string) {
    this.authorize(req, "reconciliation:read");
    return this.operations.getReconciliationBatch(id);
  }

  @Post("reconciliation/items/:id/reviews")
  review(
    @Req() req: OperatorRequest,
    @Param("id") id: string,
    @Body() body: ReviewReconciliationItemDto,
  ) {
    this.authorize(req, "reconciliation:review");
    return this.operations.reviewReconciliationItem(req.operator.id, id, body);
  }

  @Get("payments/attempts/:id/notes")
  caseNotes(@Req() req: OperatorRequest, @Param("id") id: string) {
    this.authorize(req, "payments:review");
    return this.operations.listPaymentCaseNotes(id);
  }

  @Post("payments/attempts/:id/notes")
  addCaseNote(
    @Req() req: OperatorRequest,
    @Param("id") id: string,
    @Body() body: CreateCaseNoteDto,
  ) {
    this.authorize(req, "payments:review");
    return this.operations.addPaymentCaseNote(req.operator.id, id, body);
  }
}
