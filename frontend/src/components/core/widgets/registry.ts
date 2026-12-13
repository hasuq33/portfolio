import { TextWidget } from "./text";
import { TextAreaWidget } from "./textArea";
import { BooleanWidget } from "./boolean";
import { SelectWidget } from "./select";
import { ImageWidget } from "./image";
import { TagsWidget } from "./tags";
import { ManyToManyWidget } from "./many2many";
import { MultiSelectWidget } from "./multi-select";
import { AccessRightsWidget } from "./access-rights";
import { HtmlWidget } from "./html";
import { ToggleWidget } from "./toggle";
import { CoverImageWidget } from "./cover-image";
import { ColorWidget } from "./color";
import { SignalField } from "./work-signals";
import { DurationWidget } from "./duration";

export const WidgetRegistry = {
    priority: SignalField,
    urgency: SignalField,
    duration: DurationWidget,
    text: TextWidget,
    number: TextWidget,
    email: TextWidget,
    password: TextWidget,
    url: TextWidget,
    color: ColorWidget,
    textarea: TextAreaWidget,
    html: HtmlWidget,
    switch: BooleanWidget,
    select: SelectWidget,
    image: ImageWidget,
    "cover-image": CoverImageWidget,
    toggle: ToggleWidget,
    tel: TextWidget,
    date: TextWidget,
    tags: TagsWidget,
    many2many: ManyToManyWidget,
    "multi-select": MultiSelectWidget,
    "access-rights": AccessRightsWidget,
}
