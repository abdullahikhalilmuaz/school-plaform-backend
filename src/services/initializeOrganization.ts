
import Organization from "../models/Organization";
import School from "../models/School";

export const initializeOrganization = async () => {
  const organization = await Organization.findOneAndUpdate(
    { slug: "great-achievers-group" },
    {
      $set: {
        name: "Great Achievers International Schools",
        isActive: true,
      },
      $setOnInsert: {
        slug: "great-achievers-group",
      },
    },
    { upsert: true, returnDocument: "after" }
  );

  const schools = [
    {
      name: "Daura Great Achievers International Schools",
      slug: "daura-great-achievers",
      code: "DAURA",
      primaryColor: "#6D28D9",
    },
    {
      name: "Zango Great Achievers International Schools",
      slug: "zango-great-achievers",
      code: "ZANGO",
      primaryColor: "#2563EB",
    },
  ];

  for (const schoolData of schools) {
    await School.findOneAndUpdate(
      {
        organizationId: organization._id,
        slug: schoolData.slug,
      },
      {
        $set: {
          ...schoolData,
          organizationId: organization._id,
        },
      },
      { upsert: true, returnDocument: "after" }
    );
  }

  console.log("Great Achievers organization initialized.");
  console.log("Daura and Zango schools initialized.");
};
