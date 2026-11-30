import Navigation, { type Page as BasePage } from "@tracel/timeline/desktop/Navigation";
import {Activity, Gauge, Database, Wrench, Volume2, Settings, Ellipsis} from "lucide-react";
import type {ComponentProps} from "react";
export type Page = BasePage | "quota" | "island";
const items = [
 {page:"timeline" as const,label:"Timeline explorer",text:"Timeline",Icon:Activity},
 {page:"quota" as const,label:"AI quota",text:"AI quota",Icon:Gauge},
 {page:"island" as const,label:"灵动岛",text:"灵动岛",Icon:Ellipsis},
 {page:"metrics" as const,label:"Data sources",text:"Data sources",Icon:Database},
 {page:"utilities" as const,label:"Utilities",text:"Utilities",Icon:Wrench},
 {page:"audio" as const,label:"Audio",text:"Audio",Icon:Volume2},
 {page:"settings" as const,label:"Settings",text:"Settings",Icon:Settings},
];
export default function DesktopNavigation(props: ComponentProps<typeof Navigation<Page>>) {
 return <Navigation<Page> {...props} items={items}/>;
}
