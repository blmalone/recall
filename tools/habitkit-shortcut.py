"""Write an unsigned, account-free iOS Shortcut to stdout. Requires Python 3.9+."""

import plistlib
import re
import sys
from uuid import NAMESPACE_URL, uuid5

if len(sys.argv) != 2 or not re.fullmatch(r"https://[a-zA-Z0-9.-]+", sys.argv[1]):
    sys.exit("Usage: python3 tools/habitkit-shortcut.py https://your-domain.example")

URL = sys.argv[1] + "/api/habitkit/sync"
ACTIONS, QUESTIONS = [], []


def identifier(label):
    return str(uuid5(NAMESPACE_URL, URL + "#" + label)).upper()


def action(name, output=None, **params):
    if output:
        params["UUID"] = identifier(str(len(ACTIONS)))
    ACTIONS.append(
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions." + name,
            "WFWorkflowActionParameters": params,
        }
    )
    if output:
        return {
            "Type": "ActionOutput",
            "OutputName": output,
            "OutputUUID": params["UUID"],
        }


def question(key, prompt):
    QUESTIONS.append(
        {
            "ActionIndex": len(ACTIONS) - 1,
            "Category": "Parameter",
            "ParameterKey": key,
            "Text": prompt,
        }
    )


def variable(name):
    return {"Type": "Variable", "VariableName": name}


def attachment(value):
    return {"WFSerializationType": "WFTextTokenAttachment", "Value": value}


def text(prefix, ref=None):
    value = {"string": prefix}
    if ref:
        # The prefix is ASCII. Ranges count UTF-16 code units.
        value["string"] += "\ufffc"
        value["attachmentsByRange"] = {f"{{{len(prefix)}, 1}}": ref}
    return {"WFSerializationType": "WFTextTokenString", "Value": value}


def as_number(ref):
    return dict(
        ref,
        Aggrandizements=[
            {
                "Type": "WFCoercionVariableAggrandizement",
                "CoercionItemClass": "WFNumberContentItem",
            }
        ],
    )


def condition(label, subject, operator, **values):
    action(
        "conditional",
        GroupingIdentifier=identifier(label),
        WFControlFlowMode=0,
        WFInput={"Type": "Variable", "Variable": attachment(subject)},
        WFCondition=operator,
        **values,
    )


def end(label):
    return action(
        "conditional",
        "If Result",
        WFControlFlowMode=2,
        GroupingIdentifier=identifier(label),
    )


def request(method, code, stamp, backup=None):
    headers = {
        "Authorization": text("Bearer ", code),
        "X-Baseline-Backup": text("", stamp),
    }
    items = [
        {"WFItemType": 0, "WFKey": text(key), "WFValue": value}
        for key, value in headers.items()
    ]
    body = (
        {"WFHTTPBodyType": "File", "WFRequestVariable": attachment(backup)}
        if backup
        else {}
    )
    return action(
        "downloadurl",
        "Contents of URL",
        WFURL=URL,
        WFHTTPMethod=method,
        WFHTTPHeaders={
            "WFSerializationType": "WFDictionaryFieldValue",
            "Value": {"WFDictionaryFieldValueItems": items},
        },
        **body,
    )


# These two answers are supplied in Shortcuts at import time. Never embed a token or file bookmark.
folder = action("file.getfoldercontents", "Folder Contents", Recursive=False)
question("WFFolder", "Choose the HabitKit folder in iCloud Drive.")
code = action("gettext", "Text", WFTextActionText="")
question("WFTextActionText", "Paste the sync code from your own Baseline settings.")

# Look at filenames only. An iCloud re-download can change a file's modification date.
files = action(
    "filter.files",
    "Files",
    WFContentItemInputParameter=attachment(folder),
    WFContentItemFilter={
        "WFSerializationType": "WFContentPredicateTableTemplate",
        "Value": {
            "WFActionParameterFilterPrefix": 1,
            "WFContentPredicateBoundedDate": False,
            "WFActionParameterFilterTemplates": [
                {
                    "Property": "Name",
                    "Operator": 8,
                    "Removable": True,
                    "Values": {"String": "habitkit_backup_"},
                },
                {
                    "Property": "File Extension",
                    "Operator": 4,
                    "Removable": True,
                    "Values": {"String": "json"},
                },
            ],
        },
    },
)
stamp = variable("Backup time")
backup = variable("Latest backup")
zero = action("number", "Number", WFNumberActionNumber="0")
action("setvariable", WFVariableName=stamp["VariableName"], WFInput=attachment(zero))
action(
    "repeat.each",
    GroupingIdentifier=identifier("files"),
    WFControlFlowMode=0,
    WFInput=attachment(files),
)
item = variable("Repeat Item")
name = action(
    "properties.files",
    "Details of Files",
    WFInput=attachment(item),
    WFContentItemPropertyName="Name",
)
match = action(
    "text.match",
    "Matches",
    text=text("", name),
    ShowWhenRun=False,
    WFMatchTextCaseSensitive=False,
    WFMatchTextPattern=r"\Ahabitkit_backup_[^/\r\n]+_([0-9]{13})(?:\.json)?\z",
)
condition("valid", match, 100)  # Has any value
timestamp = action(
    "text.match.getgroup",
    "Text",
    matches=attachment(match),
    ShowWhenRun=False,
    WFGetGroupType="Group At Index",
    WFGroupIndex="1",
)
condition("newer", as_number(timestamp), 2, WFNumberValue=attachment(as_number(stamp)))
action(
    "setvariable", WFVariableName=stamp["VariableName"], WFInput=attachment(timestamp)
)
action("setvariable", WFVariableName=backup["VariableName"], WFInput=attachment(item))
end("newer")
end("valid")
action(
    "repeat.each",
    "Repeat Results",
    GroupingIdentifier=identifier("files"),
    WFControlFlowMode=2,
)

# Keep the exact timestamp as text in transit. The GET never includes the file or its name.
condition("found", as_number(stamp), 2, WFNumberValue=0)
check = request("GET", code, stamp)
reply = action("gettext", "Text", WFTextActionText=text("", check))
condition("requested", reply, 4, WFConditionalActionString="upload")
request("POST", code, stamp, backup)
action("conditional", GroupingIdentifier=identifier("requested"), WFControlFlowMode=1)
action("gettext", "Text", WFTextActionText=text("", reply))
result = end("requested")
success = action(
    "text.match",
    "Matches",
    text=text("", result),
    ShowWhenRun=False,
    WFMatchTextPattern=r"\A(?:saved|skip)\z",
)
condition("failed", success, 101)  # Has no value
action(
    "notification",
    WFNotificationActionBody="Check HabitKit in Baseline.",
    WFNotificationActionSound=False,
)
end("failed")
end("found")
action("nothing")

workflow = {
    "WFWorkflowActions": ACTIONS,
    "WFWorkflowImportQuestions": QUESTIONS,
    "WFWorkflowIcon": {
        "WFWorkflowIconStartColor": 431817727,
        "WFWorkflowIconGlyphNumber": 59846,
    },
    "WFWorkflowClientVersion": "4018.0.4",
    "WFWorkflowMinimumClientVersion": 900,
    "WFWorkflowMinimumClientVersionString": "900",
    "WFWorkflowTypes": [],
    "WFQuickActionSurfaces": [],
    "WFWorkflowInputContentItemClasses": [],
    "WFWorkflowOutputContentItemClasses": [],
    "WFWorkflowHasShortcutInputVariables": False,
    "WFWorkflowHasOutputFallback": False,
}
if __name__ == "__main__":
    sys.stdout.buffer.write(plistlib.dumps(workflow, fmt=plistlib.FMT_BINARY))
