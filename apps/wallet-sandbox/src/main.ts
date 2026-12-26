import "dotenv/config";
import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
async function bootstrap() {
  if (process.env.NODE_ENV === "production")
    throw new Error("YWSP wallet sandbox is forbidden in production");
  const app = await NestFactory.create(AppModule, { rawBody: true });
  app.enableShutdownHooks();
  await app.listen(Number(process.env.YWSP_PORT ?? 4010), "127.0.0.1");
}
void bootstrap();
