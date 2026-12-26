import { Router } from "express";
import { asyncHandler } from "../middleware/asyncHandler";
import { listAll, create, update, remove } from "../controllers/users";

export const usersRouter = Router();

usersRouter.get("/",       asyncHandler(listAll));
usersRouter.post("/",      asyncHandler(create));
usersRouter.patch("/:id",  asyncHandler(update));
usersRouter.delete("/:id", asyncHandler(remove));
