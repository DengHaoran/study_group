import type { Metadata } from "next";
import { StudyGroupApp } from "./StudyGroupApp";

export const metadata: Metadata = {
  title: "博弈论学术研讨会 · 学习小组",
  description: "在线策略推演与研究积分记录，支持 2～12 位组员实时参与。",
};

export default function Home() {
  return <StudyGroupApp />;
}
