import { createFileRoute } from "@tanstack/react-router";
import { PointBoard } from "@/components/point-board";

export const Route = createFileRoute("/")({ component: PointBoard });
