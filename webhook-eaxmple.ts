import { connectToDB } from "@/utils/database";
import { NextRequest, NextResponse } from "next/server";
import { Model } from "mongoose";

// Basic config and types
const openmicConfig = {
  provider: "OpenMic",
  apiUrl: process.env.OPENMIC_API_URL || "https://api.openmic.ai/v1/call",
  apiToken: process.env.OPENMIC_API_TOKEN || "",
  retry: { max: 10, delay: 5000 },
};

function extract(data: any, key: string | ((d: any) => any)) {
  return typeof key === "function" ? key(data) : data[key];
}

async function updateCandidate(model: Model<any>, interviewId: string, phone: string, status: string, details?: any) {
  const update: any = { "candidates.$.status": status };
  if (details) {
    if (details.transcript) update["candidates.$.transcript"] = details.transcript;
    if (details.recording_url) update["candidates.$.recordingUrl"] = details.recording_url;
    if (details.call_analysis) update["candidates.$.callAnalysis"] = details.call_analysis;
    if (details.call_cost) update["candidates.$.callCost"] = details.call_cost;
    if (details.start_timestamp) update["candidates.$.startTimestamp"] = details.start_timestamp;
    if (details.end_timestamp) update["candidates.$.endTimestamp"] = details.end_timestamp;
    if (details.duration_ms) update["candidates.$.durationMs"] = details.duration_ms;
  }
  await model.updateOne({ _id: interviewId, "candidates.phone": phone }, { $set: update });
}

async function handleWebhook(req: NextRequest, model: Model<any>) {
  try {
    const data = await req.json();
    const callId = data.sessionId || data.call_id;
    const phone = data.toPhoneNumber || data.to_number;
    const status = data.type === "end-of-call-report" ? "ended" : data.call_status;
    const customerId = data.dynamicVariables?.customer_id || data.customer_id;

    if (!callId || !phone) {
      return NextResponse.json({ status: false, message: "Missing required fields" }, { status: 400 });
    }

    let interviewId = "", candidatePhone = "";
    if (customerId) {
      const parts = customerId.split("_");
      if (parts.length >= 3) {
        interviewId = parts[1];
        candidatePhone = parts.slice(2).join("_");
      } else {
        return NextResponse.json({ status: false, message: "Invalid customer_id format" }, { status: 400 });
      }
    } else {
      await connectToDB();
      const interview = await model.findOne({ "candidates.phone": phone, "candidates.callId": callId });
      if (!interview) {
        return NextResponse.json({ status: false, message: "Interview not found" }, { status: 404 });
      }
      interviewId = String(interview._id);
      candidatePhone = phone;
    }

    await connectToDB();

    if (status === "ongoing") {
      await updateCandidate(model, interviewId, candidatePhone, "ongoing", { call_status: "ongoing", callId });
    } else if (status === "ended") {
      const details: any = {
        call_status: "ended",
        transcript: data.transcript,
        recording_url: data.recordingUrl,
        call_analysis: {
          summary: data.summary,
          is_successful: data.isSuccessful,
          extracted_data: data.dynamicVariables || {},
        },
      };
      await updateCandidate(model, interviewId, candidatePhone, "ended", details);
    } else if (status === "error") {
      await updateCandidate(model, interviewId, candidatePhone, "error");
    }

    return NextResponse.json({ status: true, message: "Webhook processed", callId, status }, { status: 200 });
  } catch (error) {
    return NextResponse.json({ status: false, message: "Error", error: String(error) }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  return handleWebhook(req, VoiceInterviewModel);
}

export async function GET() {
  return NextResponse.json({ status: true, message: "OpenMic webhook active" }, { status: 200 });
}

export async function PUT(req: NextRequest) {
  const data = await req.json();
  const callId = data.sessionId || data.call_id;
  const phone = data.toPhoneNumber || data.to_number;
  const status = data.type === "end-of-call-report" ? "ended" : data.call_status;
  const customerId = data.dynamicVariables?.customer_id || data.customer_id;
  if (!callId || !phone) {
    return NextResponse.json({ status: false, message: "Missing required fields" }, { status: 400 });
  }
  const parts = customerId.split("_");
  if (parts.length >= 3) {
    return NextResponse.json({ status: true, message: "Test processed", data: { interviewId: parts[1], candidatePhone: parts.slice(2).join("_"), callId, phone, status, customerId } }, { status: 200 });
  }
  return NextResponse.json({ status: false, message: "Invalid customer_id format", customerId }, { status: 400 });
}